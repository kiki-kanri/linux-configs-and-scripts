// Usage: sudo scripts/kit/run.sh scripts/bootstrap.ts

import { hostname as readHostname } from 'node:os';

import { Command } from '@commander-js/extra-typings';
import {
    execaParsed,
    run,
    runScript,
} from '@kikiutils/scripts-kit/exec';
import { isProxmox } from '@kikiutils/scripts-kit/linux/system';
import { logger } from '@kikiutils/scripts-kit/logger';
import { resolveValue } from '@kikiutils/scripts-kit/prompt';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';

import { markApplied } from './libs/state';

new Command().description('Sets up a host from the base packages to the tuning by running the other scripts in order, after asking for the time zone, the hostname and the sshd settings. Safe to rerun: every step brings the host to the same state.').parse();

function validateHostname(value: string) {
    // Dots too: a host may carry its fully qualified name, and the one it has now is the default.
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i.test(value)) return 'Labels of letters, digits and hyphens, at most 63 characters each, separated by dots.';
}

assertRoot();
if (!process.stdin.isTTY) throw new Error('A terminal is required to ask for the time zone, the hostname and the sshd settings; run it from an interactive shell.');
const proxmox = await isProxmox();

// First, so that everything the questions and the later steps rely on is there: tzdata, sshd, ufw.
await runScript('install/base-packages.ts', '--initial-setup');

const currentTimezone = (await execaParsed`timedatectl show --property=Timezone --value`).stdout;
const timezones = new Set((await execaParsed`timedatectl list-timezones`).stdout.split('\n'));
const timezoneUnset = /^(?:Etc\/)?UTC$/.test(currentTimezone);
const timezone = await resolveValue({
    default: timezoneUnset ? 'Asia/Taipei' : currentTimezone,
    message: 'Time zone',
    validate: (value) => timezones.has(value) ? undefined : 'No such time zone; see timedatectl list-timezones.',
});

if (timezone !== currentTimezone) {
    await run`timedatectl set-timezone ${timezone}`;
    // This process read the old zone at start; the steps it runs next would log in the new one.
    process.env.TZ = timezone;
}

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
        await hostsPath.replaceFile(hosts.replace(/^127\.0\.1\.1\s.*$/m, (line) => line.split(/(\s+)/).map((word) => word === currentHostname ? hostname : word).join('')));
    }

    // cloud-init would put the instance's name back at the next boot, in the hostname and in /etc/hosts.
    const cloudConfigDir = new Path('/etc/cloud/cloud.cfg.d');
    const cloudConfigPath = cloudConfigDir.join('99-linux-configs-hostname.cfg');
    if (await cloudConfigDir.exists() && hostname !== currentHostname) {
        await cloudConfigPath.replaceFile('preserve_hostname: true\nmanage_etc_hosts: false\n', 0o644);
    }
}

// The hosts have no IPv6 connectivity, so UFW's v6 rules would only be noise. Before ssh.ts, which adds the sshd port rule, so no v6 copy of it is left behind. Enabling UFW is left to the administrator.
const ufwDefaultsPath = new Path('/etc/default/ufw');
const ufwDefaults = await ufwDefaultsPath.readFile('utf8');
const updatedUfwDefaults = ufwDefaults.replace(/^IPV6=yes$/m, 'IPV6=no');
if (updatedUfwDefaults !== ufwDefaults) await ufwDefaultsPath.replaceFile(updatedUfwDefaults);

// The nodes of a cluster reach one another as root over SSH on port 22, for migrations among other things.
if (proxmox) logger.warn('On a Proxmox VE cluster node, keep sshd on port 22 and root login allowed.');
await runScript('security/ssh.ts');

await runScript('system/shell.ts', '--yes');
await runScript('security/js-package-managers.ts', '--yes');
await runScript('system/locale.ts');
await runScript('system/motd.ts');
await runScript('system/vim.ts');
await runScript('security/fail2ban.ts');
await runScript('security/kernel.ts');
await runScript('security/privacy.ts');
await runScript('security/permissions.ts');
await runScript('security/blocklist.ts');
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

logger.info('UFW has the sshd port allowed but is not enabled; enable it with: ufw enable');
// Both would filter the same traffic with separate rule sets.
if (proxmox && (await execaParsed({ reject: false })`pve-firewall status`).stdout.startsWith('Status: enabled')) {
    logger.warn('The Proxmox VE firewall is enabled: allow the sshd port there and leave UFW disabled.');
}

await markApplied();
logger.success('The host is set up. Reboot to apply the kernel and memory tuning.');
