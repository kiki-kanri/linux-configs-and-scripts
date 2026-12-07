// Usage: sudo scripts/kit/run.sh scripts/bootstrap.ts

import { hostname as readHostname } from 'node:os';

import { Command } from '@commander-js/extra-typings';
import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';

import {
    execaParsed,
    run,
} from './libs/exec';
import { replaceFile } from './libs/fs';
import { resolveValue } from './libs/prompt';
import {
    assertRoot,
    isProxmox,
} from './libs/system';

const scriptsDir = new Path(import.meta.dir);

new Command().description('Sets up a host from the base packages to the tuning by running the other scripts in order, after asking for the time zone, the hostname and the sshd settings. Safe to rerun: every step brings the host to the same state.').parse();

async function runScript(script: string, ...args: string[]) {
    logger.info(`Running ${script}...`);
    await run`${process.execPath} ${scriptsDir.join(script).value} ${args}`;
}

function validateHostname(value: string) {
    // Dots too: a host may carry its fully qualified name, and the one it has now is the default.
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i.test(value)) return 'Labels of letters, digits and hyphens, at most 63 characters each, separated by dots.';
}

assertRoot();
if (!process.stdin.isTTY) throw new Error('A terminal is required: the time zone, the hostname and the sshd settings are asked for.');
const proxmox = await isProxmox();

// First, so that everything the questions and the later steps rely on is there: tzdata, sshd, ufw.
await runScript('install/base-packages.ts', '--initial-setup');

const currentTimezone = (await execaParsed`timedatectl show --property=Timezone --value`).stdout;
const timezones = new Set((await execaParsed`timedatectl list-timezones`).stdout.split('\n'));
const timezone = await resolveValue({
    // A host left on UTC has not been given one yet.
    default: /^(?:Etc\/)?UTC$/.test(currentTimezone) ? 'Asia/Taipei' : currentTimezone,
    message: 'Time zone',
    validate: (value) => timezones.has(value) ? undefined : 'No such time zone; see timedatectl list-timezones.',
});

if (timezone !== currentTimezone) await run`timedatectl set-timezone ${timezone}`;

// Not on Proxmox VE, where the node's configuration is stored under its hostname.
if (!proxmox) {
    const currentHostname = readHostname();
    const hostname = await resolveValue({
        default: currentHostname,
        message: 'Hostname',
        validate: validateHostname,
    });

    if (hostname !== currentHostname) {
        await run`hostnamectl set-hostname ${hostname}`;
        const hostsPath = new Path('/etc/hosts');
        const hosts = await hostsPath.readFile('utf8');
        // The line Debian and Ubuntu resolve the host's own name with; its other names stay.
        await replaceFile(hostsPath, hosts.replace(/^127\.0\.1\.1\s.*$/m, (line) => line.split(/(\s+)/).map((word) => word === currentHostname ? hostname : word).join('')));
        // cloud-init would put the instance's name back at the next boot.
        const cloudConfigDir = new Path('/etc/cloud/cloud.cfg.d');
        if (await cloudConfigDir.exists()) await replaceFile(cloudConfigDir.join('99-linux-configs-hostname.cfg'), 'preserve_hostname: true\n', 0o644);
    }
}

// The nodes of a cluster reach one another as root over SSH on port 22, for migrations among other things.
if (proxmox) logger.warn('On a Proxmox VE cluster node, keep sshd on port 22 and root login allowed.');
// Asks for the port and the login settings itself, with what sshd uses now as the defaults.
await runScript('security/ssh.ts');

// The hosts have no IPv6 connectivity, and the rules UFW would add for it are never the ones looked at. ssh.ts has
// allowed the sshd port; enabling UFW is left to the administrator.
const ufwDefaultsPath = new Path('/etc/default/ufw');
const ufwDefaults = await ufwDefaultsPath.readFile('utf8');
if (/^IPV6=yes$/m.test(ufwDefaults)) await replaceFile(ufwDefaultsPath, ufwDefaults.replace(/^IPV6=yes$/m, 'IPV6=no'));

await runScript('system/shell.ts', '--yes');
await runScript('security/js-package-managers.ts', '--yes');
await runScript('system/locale.ts');
await runScript('system/motd.ts');
await runScript('system/vim.ts');
await runScript('security/fail2ban.ts');
await runScript('security/kernel.ts');
await runScript('tuning/memory.ts');
await runScript('tuning/network.ts');
await runScript('install/7zip.ts');
await runScript('install/bin.ts');
try {
    await runScript('install/shfmt.ts');
} catch {
    // A formatter is not worth stopping the setup of a host for.
    logger.warn('shfmt was not installed; rerun scripts/install/shfmt.ts later.');
}

logger.success('The host is set up. Reboot to apply the kernel and memory tuning.');
logger.info('UFW has the sshd port allowed but is not enabled; enable it with: ufw enable');
// Both would filter the same traffic with separate rule sets.
if (proxmox && (await execaParsed({ reject: false })`pve-firewall status`).stdout.startsWith('Status: enabled')) {
    logger.warn('The Proxmox VE firewall is enabled: allow the sshd port there and leave UFW disabled.');
}
