// Usage: sudo scripts/kit/run.sh scripts/security/ssh.ts [options]

import { Command } from '@commander-js/extra-typings';
import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';

import { installConf } from '../libs/conf';
import {
    execaParsed,
    run,
} from '../libs/exec';
import {
    makeDirectory,
    replaceFile,
} from '../libs/fs';
import { resolveValue } from '../libs/prompt';
import { assertRoot } from '../libs/system';

// sshd keeps the first value it reads for a setting and the main file includes sshd_config.d at its top, so this file
// decides every setting it names, whatever the main file or a later drop-in such as cloud-init's says.
const dropInPath = new Path('/etc/ssh/sshd_config.d/00-linux-configs.conf');
const mainPath = new Path('/etc/ssh/sshd_config');
const rootLoginModes = [
    'yes',
    'prohibit-password',
    'forced-commands-only',
    'no',
];

const options = new Command()
    .description('Configures sshd through one drop-in file and allows the port in UFW. What is not given keeps its current value; a terminal is asked to confirm it. Also enables a unit that generates missing host keys at boot, for machines cloned from a template without them.')
    .option('-p, --port <port>', 'port sshd listens on')
    .option('--permit-root-login <mode>', `root login: ${rootLoginModes.join(', ')}`)
    .option('--password-authentication <yes|no>', 'whether passwords are accepted')
    .parse()
    .opts();

async function readEffectiveConfig() {
    const settings = new Map<string, string[]>();
    const { stdout } = await execaParsed`sshd -T`;
    for (const line of stdout.split('\n')) {
        const [key, ...values] = line.split(' ');
        settings.set(
            key!,
            [
                ...settings.get(key!) ?? [],
                values.join(' '),
            ],
        );
    }

    return settings;
}

async function restartSshd(usesSocket: boolean) {
    if (!usesSocket) return await run`systemctl restart ssh.service`;
    await run`systemctl daemon-reload`;
    // The service too: once the socket has failed to bind, restarting the socket alone leaves the service stopped,
    // and without its runtime directory sshd -T fails until the next connection starts it.
    await run`systemctl restart ssh.socket ssh.service`;
}

function validateChoice(choices: string[]) {
    return (value: string) => choices.includes(value) ? undefined : `expected one of: ${choices.join(', ')}`;
}

function validatePort(value: string) {
    return /^[1-9]\d*$/.test(value) && Number(value) <= 65535 ? undefined : 'expected a port from 1 to 65535';
}

assertRoot();
await installConf('etc/systemd/system/ssh-host-keys.service', 0o644);
await run`systemctl enable ssh-host-keys.service`;
// sshd refuses even to print or check its configuration without this directory. On Ubuntu, where a socket starts
// sshd, it only appears with the first connection, which a host set up from its console has not had.
await makeDirectory(new Path('/run/sshd'), 0o755);
const current = await readEffectiveConfig();
// Ubuntu starts sshd from a socket unit whose ports a generator derives from the sshd configuration. Read once: a
// restart that fails leaves the unit failed, and the rollback has to restart that same unit.
const usesSocket = (await execaParsed({ reject: false })`systemctl is-active ssh.socket`).stdout === 'active';
const currentPort = current.get('port')![0]!;
// sshd -T still prints the old name of prohibit-password.
const currentRootLogin = current.get('permitrootlogin')![0]!.replace('without-password', 'prohibit-password');
const port = await resolveValue({
    default: currentPort,
    message: 'SSH port',
    validate: validatePort,
    value: options.port,
});

const rootLogin = await resolveValue({
    default: currentRootLogin,
    message: `Root login (${rootLoginModes.join(', ')})`,
    validate: validateChoice(rootLoginModes),
    value: options.permitRootLogin,
});

const passwordAuthentication = await resolveValue({
    default: current.get('passwordauthentication')![0]!,
    message: 'Password authentication (yes, no)',
    validate: validateChoice([
        'yes',
        'no',
    ]),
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

const previousDropIn = await dropInPath.exists() ? await dropInPath.readFile('utf8') : undefined;
if (previousDropIn === dropIn) {
    logger.info(`${dropInPath.value} is up to date.`);
} else {
    logger.info(`Writing ${dropInPath.value}...`);
    await replaceFile(dropInPath, dropIn, 0o644);
}

let restartAttempted = false;
try {
    await run`sshd -t`;
    // Port lines add up instead of overriding one another, so one in any other file keeps that port open as well.
    // Temporary: a host not yet through cleanup/sshd-config.ts still has the same Port line in its main file, which
    // sshd reports a second time.
    const ports = [...new Set((await readEffectiveConfig()).get('port'))];
    if (ports.length !== 1 || ports[0] !== port) {
        throw new Error(`sshd would listen on ports ${ports.join(', ')} instead of only ${port}; ${mainPath.value} or another file in ${dropInPath.parent.value} sets Port. Remove that line, then rerun.`);
    }

    if (Bun.which('ufw')) {
        // Before sshd moves, so the new port is reachable the moment it listens. Enabling UFW is left to the
        // administrator.
        logger.info(`Allowing port ${port} in UFW...`);
        await run`ufw allow ${port}/tcp comment ssh`;
    }

    restartAttempted = true;
    await restartSshd(usesSocket);
} catch (error) {
    if (previousDropIn !== dropIn) {
        logger.warn(`Restoring the previous ${dropInPath.value}...`);
        if (previousDropIn === undefined) await dropInPath.rm();
        else await replaceFile(dropInPath, previousDropIn, 0o644);

        // A restart that failed, for one because something else holds the port, leaves sshd not listening at all.
        if (restartAttempted) await restartSshd(usesSocket);
    }

    throw error;
}

if (port !== currentPort) {
    logger.warn(`sshd moved from port ${currentPort} to ${port}. Keep this session open until a new one on port ${port} works; then remove the UFW rule for port ${currentPort} and rerun scripts/security/fail2ban.ts.`);
}

logger.success(`sshd configured: port ${port}, root login ${rootLogin}, password authentication ${passwordAuthentication}.`);
