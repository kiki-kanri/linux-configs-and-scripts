// Usage: sudo scripts/kit/run.sh scripts/security/fail2ban.ts

import { Command } from '@commander-js/extra-typings';
import {
    run,
    runParsed,
} from '@kikiutils/scripts-kit/exec';
import { installMissingPackages } from '@kikiutils/scripts-kit/linux/apt';
import { readSupportedOsRelease } from '@kikiutils/scripts-kit/linux/os';
import { logger } from '@kikiutils/scripts-kit/logger';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { waitUntil } from '@kikiutils/scripts-kit/wait';
import { Path } from '@kikiutils/shared/classes/path';

import * as paths from '../constants/paths';
import { installConf } from '../libs/conf';
import { readSshdPorts } from '../libs/sshd';
import { markApplied } from '../libs/state';

new Command().description('Installs Fail2Ban with the sshd and recidive jails, and the nginx jails where nginx is installed.').parse();

async function buildSshdJail() {
    // The effective configuration covers Include directives.
    const ports = await readSshdPorts();
    if (ports.length === 0) throw new Error('No listening port found in the output of sshd -T; check the sshd configuration.');
    return `[sshd]\nenabled = true\nport = ${ports.join(',')}\nbackend = systemd\nmode = aggressive\n`;
}

async function waitForFail2ban() {
    // The packaged unit is Type=simple: systemctl returns before the socket is ready.
    if (
        await waitUntil(
            async () => !(await runParsed({ reject: false })`fail2ban-client ping`).failed,
            {
                intervalMs: 1000,
                timeoutMs: 15_000,
            },
        )
    ) return;

    throw new Error('Fail2Ban did not become ready within 15 seconds; check journalctl -u fail2ban.');
}

assertRoot();
await readSupportedOsRelease();

// python3-systemd is only a recommendation of fail2ban, yet the systemd backend needs it.
await installMissingPackages([
    'fail2ban',
    'nftables',
    'python3-systemd',
]);

logger.info('Installing Fail2Ban configuration...');
await installConf('etc/fail2ban/fail2ban.d/10-linux-configs.local', 0o644);
await installConf('etc/fail2ban/jail.d/10-defaults.local', 0o644);
await installConf('etc/fail2ban/jail.d/20-recidive.local', 0o644);
// Generated: the ports follow the sshd configuration; security/ssh.ts reruns this script when it moves sshd, as install/nginx/index.ts does for the nginx jails.
await paths.fail2banSshdJailPath.replaceFile(`# Managed by linux-configs-and-scripts.\n${await buildSshdJail()}`, 0o644);
if (await paths.nginx.binPath.exists()) {
    await installConf('etc/fail2ban/action.d/nginx-deny.conf', 0o644);
    await installConf('etc/fail2ban/jail.d/30-nginx.local', 0o644);
    await installConf('etc/systemd/system/fail2ban.service.d/10-nginx-ordering.conf', 0o644);
}

// The recidive jail reads it: with the log deleted, Fail2Ban rejects the configuration before it would create the file.
const logPath = new Path('/var/log/fail2ban.log');
if (!await logPath.exists()) await logPath.replaceFile('', 0o640);
await run`fail2ban-client -t`;

logger.info('Enabling and restarting Fail2Ban...');
// Loads the ordering drop-in installed with the nginx jails.
await run`systemctl daemon-reload`;
await run`systemctl --quiet enable fail2ban`;
await run`systemctl restart fail2ban`;
await waitForFail2ban();
const { stdout: status } = await runParsed`fail2ban-client status`;
await markApplied();
logger.success(`Fail2Ban installed; jails: ${/Jail list:\s*(.*)/.exec(status)?.[1]}.`);
