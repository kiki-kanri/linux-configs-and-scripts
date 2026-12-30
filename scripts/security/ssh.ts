// Usage: sudo scripts/kit/run.sh scripts/security/ssh.ts [--port <port>] [--permit-root-login <mode>] [--password-authentication <yes|no>]

import {
    Command,
    Option,
} from '@commander-js/extra-typings';
import {
    run,
    runScript,
} from '@kikiutils/scripts-kit/exec';
import { backupFiles } from '@kikiutils/scripts-kit/files';
import { isUnitActive } from '@kikiutils/scripts-kit/linux/systemd';
import { logger } from '@kikiutils/scripts-kit/logger';
import { resolveValue } from '@kikiutils/scripts-kit/prompt';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';

import * as paths from '../constants/paths';
import {
    installConf,
    installFile,
} from '../libs/conf';
import { yesNoOption } from '../libs/prompt';
import {
    readSshdConfig,
    readSshdPorts,
} from '../libs/sshd';
import { markApplied } from '../libs/state';
import {
    isPortAllowed,
    readUfwRules,
} from '../libs/ufw';

// sshd keeps the first value it reads for a setting and the main file includes sshd_config.d at its top, so this file decides every setting it names, whatever the main file or a later drop-in such as cloud-init's says.
const dropInPath = new Path('/etc/ssh/sshd_config.d/00-linux-configs.conf');
const rootLoginModes = [
    'yes',
    'prohibit-password',
    'forced-commands-only',
    'no',
];

const options = new Command()
    .description('Configures sshd through one drop-in file and allows the port in UFW. Settings not given keep their current values, offered for confirmation when run from a terminal. Also enables a unit that generates missing host keys at boot, for machines cloned from a template without them.')
    .option('-p, --port <port>', 'port sshd listens on')
    .addOption(new Option('--permit-root-login <mode>', 'root login').choices(rootLoginModes))
    .addOption(yesNoOption('--password-authentication <yes|no>', 'whether passwords are accepted'))
    .parse()
    .opts();

async function restartSshd(usesSocket: boolean) {
    if (!usesSocket) return await run`systemctl restart ssh.service`;
    await run`systemctl daemon-reload`;
    // The service too: once the socket has failed to bind, restarting the socket alone leaves the service stopped, and without its runtime directory sshd -T fails until the next connection starts it.
    await run`systemctl restart ssh.socket ssh.service`;
}

assertRoot();
const current = await readSshdConfig();
// Ubuntu starts sshd from a socket unit whose ports a generator derives from the sshd configuration. Read once: a restart that fails leaves the unit failed, and the rollback has to restart that same unit.
const usesSocket = await isUnitActive('ssh.socket');
const currentPort = current.get('port')![0]!;
// sshd -T still prints the old name of prohibit-password.
const currentRootLogin = current.get('permitrootlogin')![0]!.replace('without-password', 'prohibit-password');
const port = await resolveValue({
    default: currentPort,
    message: 'SSH port',
    validate: (value) => /^[1-9]\d*$/.test(value) && Number(value) <= 65535 ? undefined : 'Expected a port from 1 to 65535.',
    value: options.port,
});

const rootLogin = await resolveValue({
    default: currentRootLogin,
    choices: rootLoginModes,
    message: 'Root login',
    value: options.permitRootLogin,
});

const passwordAuthentication = await resolveValue({
    default: current.get('passwordauthentication')![0]!,
    choices: [
        'yes',
        'no',
    ],
    message: 'Password authentication',
    value: options.passwordAuthentication,
});

// Subsystem stays in the main file: OpenSSH before 9.5 refuses to start when it is defined twice.
const dropIn = `# Managed by scripts/security/ssh.ts of linux-configs-and-scripts; rerun it to change a setting.
Port ${port}
AddressFamily inet
PermitRootLogin ${rootLogin}
PasswordAuthentication ${passwordAuthentication}
KbdInteractiveAuthentication no
PubkeyAuthentication yes
UsePAM yes
MaxAuthTries 3
AllowAgentForwarding no
AllowTcpForwarding yes
X11Forwarding no
PrintMotd no
AcceptEnv LANG LC_* COLORTERM NO_COLOR
`;

await installConf('etc/systemd/system/ssh-host-keys.service', 0o644);
await run`systemctl --quiet enable ssh-host-keys.service`;
const restoreDropIn = await backupFiles([dropInPath]);
const dropInChanged = await installFile(dropInPath, dropIn, 0o644);
logger.info(dropInChanged ? `Wrote ${dropInPath.value}.` : `${dropInPath.value} is up to date.`);

let portNewlyAllowed = false;
let restartAttempted = false;
try {
    await run`sshd -t`;
    // Port lines add up instead of overriding one another, so one in any other file keeps that port open as well, and a ListenAddress with a port of its own ignores Port.
    const ports = await readSshdPorts();
    if (ports.length !== 1 || ports[0] !== Number(port)) {
        throw new Error(`sshd would listen on ports ${ports.join(', ')} instead of only ${port}; /etc/ssh/sshd_config or another file in ${dropInPath.parent.value} sets Port or a ListenAddress with a port. Remove that line, then rerun.`);
    }

    if (Bun.which('ufw')) {
        // Before sshd moves, so the new port is reachable the moment it listens. Enabling UFW is left to the administrator.
        logger.info(`Allowing port ${port} in UFW...`);
        portNewlyAllowed = !isPortAllowed(await readUfwRules(), Number(port), 'tcp', { unrestricted: true });
        await run`ufw allow ${port}/tcp comment ssh`;
    }

    restartAttempted = true;
    await restartSshd(usesSocket);
} catch (error) {
    if (dropInChanged) {
        logger.warn(`Restoring the previous ${dropInPath.value}...`);
        await restoreDropIn();

        // A restart that failed, for one because something else holds the port, leaves sshd not listening at all.
        if (restartAttempted) await restartSshd(usesSocket);
        // It would let the network reach whatever else holds the port.
        if (portNewlyAllowed) await run`ufw delete allow ${port}/tcp`;
    }

    throw error;
}

if (port !== currentPort) {
    if (await paths.fail2banSshdJailPath.exists()) await runScript('security/fail2ban.ts');
    logger.warn(`sshd moved from port ${currentPort} to ${port}. Keep this session open until a new one on port ${port} works; then remove the UFW rule for port ${currentPort}.`);
}

await markApplied();
logger.success(`sshd configured: port ${port}, root login ${rootLogin}, password authentication ${passwordAuthentication}.`);
