// Usage: sudo scripts/kit/run.sh scripts/security/fail2ban.ts

import { setTimeout as sleep } from 'node:timers/promises';

import { Command } from '@commander-js/extra-typings';
import {
    execaParsed,
    run,
} from '@kikiutils/scripts-kit/exec';
import { updateAptIndex } from '@kikiutils/scripts-kit/linux/apt';
import { readSupportedOsRelease } from '@kikiutils/scripts-kit/linux/system';
import { logger } from '@kikiutils/scripts-kit/logger';
import { assertRoot } from '@kikiutils/scripts-kit/system';

import * as paths from '../constants/paths';
import { installConf } from '../libs/conf';
import { installNginxJails } from '../libs/nginx/conf';
import { readSshdConfig } from '../libs/sshd';
import { markApplied } from '../libs/state';

new Command().description('Installs Fail2Ban with the sshd and recidive jails, and the nginx jails where nginx is installed.').parse();

async function buildSshdJail() {
    // The effective configuration covers Include directives; ListenAddress lines carry every listening port, including ports set there instead of with Port.
    const addresses = (await readSshdConfig()).get('listenaddress') ?? [];
    const ports = [...new Set(addresses.flatMap((address) => /:(\d+)$/.exec(address)?.[1] ?? []))];
    if (ports.length === 0) throw new Error('No listening port found in the output of sshd -T; check the sshd configuration.');
    return `[sshd]\nenabled = true\nport = ${ports.join(',')}\nbackend = systemd\nmode = aggressive\n`;
}

async function waitForFail2ban() {
    // The packaged unit is Type=simple: systemctl returns before the socket is ready.
    for (let attempt = 0; attempt < 15; attempt++) {
        if (!(await execaParsed({ reject: false })`fail2ban-client ping`).failed) return;
        await sleep(1000);
    }

    throw new Error('Fail2Ban did not become ready within 15 seconds; check journalctl -u fail2ban.');
}

assertRoot();
await readSupportedOsRelease();

logger.info('Installing Fail2Ban packages...');
await updateAptIndex();
// python3-systemd is only a recommendation of fail2ban, yet the systemd backend needs it.
await run`apt-get install -y --no-install-recommends fail2ban nftables python3-systemd`;

logger.info('Installing Fail2Ban configuration...');
await installConf('etc/fail2ban/fail2ban.d/10-linux-configs.local', 0o644);
await installConf('etc/fail2ban/jail.d/10-defaults.local', 0o644);
await installConf('etc/fail2ban/jail.d/20-recidive.local', 0o644);
// Generated: the ports follow the sshd configuration; security/ssh.ts reruns this script when it moves sshd.
await paths.fail2ban.sshdJail.replaceFile(`# Managed by linux-configs-and-scripts.\n${await buildSshdJail()}`, 0o644);
if (await paths.nginx.bin.exists()) await installNginxJails();
await run`fail2ban-client -t`;

logger.info('Enabling and restarting Fail2Ban...');
// Loads the ordering drop-in installed with the nginx jails.
await run`systemctl daemon-reload`;
await run`systemctl --quiet enable fail2ban`;
await run`systemctl restart fail2ban`;
await waitForFail2ban();
const { stdout: status } = await execaParsed`fail2ban-client status`;
await markApplied();
logger.success(`Fail2Ban installed; jails: ${/Jail list:\s*(.*)/.exec(status)?.[1]}.`);
