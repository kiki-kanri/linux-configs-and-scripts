// Usage: sudo scripts/kit/run.sh scripts/bootstrap.ts

import { hostname as readHostname } from 'node:os';

import { Command } from '@commander-js/extra-typings';
import {
    run,
    runParsed,
    runScript,
} from '@kikiutils/scripts-kit/exec';
import { updateTextFile } from '@kikiutils/scripts-kit/files';
import {
    isProxmox,
    isProxmoxFirewallEnabled,
} from '@kikiutils/scripts-kit/linux/os';
import { logger } from '@kikiutils/scripts-kit/logger';
import {
    assertInteractive,
    confirm,
    resolveValue,
} from '@kikiutils/scripts-kit/prompt';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';

import { markApplied } from './libs/state';
import { isUfwActive } from './libs/ufw';

new Command().description('Sets up a host from the base packages to the tuning by running the other scripts in order, after asking for the time zone, the hostname, the sshd settings and, where they apply, a desktop\'s connectivity check and printing, a virtual machine\'s guest agent and TRIM on encrypted disks, then offers to enable UFW and install Docker, nginx and acme.sh. Safe to rerun: every step brings the host to the same state.').parse();

assertRoot();
assertInteractive('run it from an interactive shell to answer its questions');
const proxmox = await isProxmox();

// First, so that everything the questions and the later steps rely on is there: tzdata, sshd, ufw.
await runScript('install/base-packages.ts', '--initial-setup');

const currentTimezone = (await runParsed`timedatectl show --property=Timezone --value`).stdout;
const timezones = new Set((await runParsed`timedatectl list-timezones`).stdout.split('\n'));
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
        // Dots too: a host may carry its fully qualified name, and the one it has now is the default.
        validate: (value) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i.test(value) ? undefined : 'Labels of letters, digits and hyphens, at most 63 characters each, separated by dots.',
    });

    // The current one may be only transient: GCP's images write no /etc/hostname, and with cloud-init off and no polkit to let networkd take the DHCP name, the host boots as localhost.
    const staticHostname = (await new Path('/etc/hostname').readFileIfExists('utf8'))?.trim();
    const changed = hostname !== currentHostname || hostname !== staticHostname;
    if (changed) {
        await run`hostnamectl set-hostname ${hostname}`;
        // The line Debian and Ubuntu resolve the host's own name with; its other names stay.
        await updateTextFile(new Path('/etc/hosts'), (hosts) => hosts.replace(/^127\.0\.1\.1\s.*$/m, (line) => line.split(/(\s+)/).map((word) => word === currentHostname ? hostname : word).join('')));
    }

    // cloud-init would put the instance's name back at the next boot, in the hostname and in /etc/hosts.
    const cloudConfigDir = new Path('/etc/cloud/cloud.cfg.d');
    const cloudConfigPath = cloudConfigDir.join('99-linux-configs-hostname.cfg');
    if (await cloudConfigDir.exists() && changed) {
        await cloudConfigPath.replaceFile('preserve_hostname: true\nmanage_etc_hosts: false\n', 0o644);
    }
}

// The hosts have no IPv6 connectivity, so UFW's v6 rules would only be noise. Before ssh.ts, which adds the sshd port rule, so no v6 copy of it is left behind.
await updateTextFile(new Path('/etc/default/ufw'), (defaults) => defaults.replace(/^IPV6=yes$/m, 'IPV6=no'));

// The nodes of a cluster reach one another as root over SSH on port 22, for migrations among other things.
if (proxmox) logger.warn('On a Proxmox VE cluster node, keep sshd on port 22 and root login allowed.');
await runScript('security/ssh.ts');

await runScript('system/shell.ts', '--yes');
await runScript('security/js-package-managers.ts', '--yes');
await runScript('system/locale.ts');
await runScript('system/motd.ts');
await runScript('system/vim.ts');
await runScript('system/desktop.ts');
await runScript('system/virtual-machine.ts');
try {
    await runScript('system/encrypted-trim.ts');
} catch {
    // Most likely a wrong passphrase, which must not leave the host without the security steps below.
    logger.warn('TRIM is not set up on every encrypted disk; rerun scripts/system/encrypted-trim.ts later.');
}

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

await markApplied();

if (await isProxmoxFirewallEnabled()) logger.warn('The Proxmox VE firewall is enabled: allow the sshd port there and leave UFW disabled.');
// Not on Proxmox VE, which has its own firewall: UFW allowing only SSH would block the web interface and corosync.
const enableUfw = !proxmox && await confirm({ message: 'Enable UFW? The setup has allowed the sshd port' });

const docker = await confirm({ message: 'Install Docker and ufw-docker?' });
const nginx = await confirm({ message: 'Install nginx?' });
const acme = await confirm({ message: 'Install acme.sh?' });

// --force skips UFW's own prompt about disrupting SSH; ssh.ts has allowed the sshd port.
if (enableUfw) await run`ufw --force enable`;
// Before the long nginx build, so that its email question comes right after the ones above.
if (acme) await runScript('install/acme.ts');
if (docker) {
    await runScript('install/docker.ts');
    if (await isUfwActive()) await runScript('install/ufw-docker.ts');
    else logger.warn('UFW is not active, so ufw-docker was not installed; after enabling UFW, run scripts/install/ufw-docker.ts.');
}

if (nginx) await runScript('install/nginx.ts');
logger.success('The host is set up. Reboot to apply the kernel and memory tuning.');
