// Usage: sudo scripts/kit/run.sh scripts/install/base-packages.ts [--initial-setup]

import { Command } from '@commander-js/extra-typings';
import { run } from '@kikiutils/scripts-kit/exec';
import {
    installPackages,
    listInstalledPackages,
    purgePackages,
    updateAptIndex,
} from '@kikiutils/scripts-kit/linux/apt';
import {
    isProxmox,
    readSupportedOsRelease,
} from '@kikiutils/scripts-kit/linux/os';
import { logger } from '@kikiutils/scripts-kit/logger';
import { assertRoot } from '@kikiutils/scripts-kit/system';

import { installConf } from '../libs/conf';
import { markApplied } from '../libs/state';

const basePackages = [
    'acl',
    'bash-completion',
    'bind9-dnsutils',
    'bsdextrautils',
    'ca-certificates',
    'cron',
    'curl',
    'git',
    'htop',
    'iftop',
    'iotop',
    'iproute2',
    'iputils-ping',
    'jq',
    'locales',
    'logrotate',
    'lsd',
    'lsof',
    'ncdu',
    'net-tools',
    'netcat-openbsd',
    'nmap',
    'openssh-server',
    'psmisc',
    'ripgrep',
    'rsync',
    'screen',
    'tar',
    'tcpdump',
    'tmux',
    'tree',
    'tzdata',
    'ufw',
    'unzip',
    'vim',
    'wget',
    'whois',
    'xz-utils',
];

// systemd-timesyncd conflicts with the others, so installing it where one of them runs, such as chrony on Ubuntu 25.10 and later or on Proxmox VE, would remove that one.
const timeSyncPackages = [
    'chrony',
    'ntp',
    'ntpsec',
    'openntpd',
    'systemd-timesyncd',
];

const options = new Command()
    .description('Installs the base packages and turns automatic upgrades off: the package lists are still refreshed daily, but updates are only installed by hand.')
    .option('--initial-setup', 'also upgrade installed packages and remove open-vm-tools')
    .parse()
    .opts();

assertRoot();
const { release } = await readSupportedOsRelease();
// Before the index update, whose hook then writes the count of waiting security updates for the MOTD.
await installConf('etc/apt/apt.conf.d/99-linux-configs-updates', 0o644);
await installConf('etc/apt/apt.conf.d/80-linux-configs-retries', 0o644);
logger.info('Updating the package index...');
await updateAptIndex();
if (options.initialSetup) {
    logger.info('Upgrading installed packages...');
    // Proxmox VE only supports dist-upgrade: its packages add and drop dependencies between releases, which upgrade holds back.
    // Nothing can answer dpkg's question about a configuration file both the administrator and the package changed: keep the administrator's copy, as unattended-upgrades does.
    await run`apt-get ${await isProxmox() ? 'dist-upgrade' : 'upgrade'} -y -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold`;
}

logger.info('Installing base packages...');
await installPackages([
    ...basePackages,
    ...release === 'debian:13' ? [] : ['software-properties-common'],
]);

// Some minimal images, such as LXD's Debian ones, come without any, and the clock then drifts.
const installed = await listInstalledPackages();
if (!timeSyncPackages.some((name) => installed.has(name))) {
    logger.info('Installing systemd-timesyncd: no time synchronization is installed...');
    await installPackages(['systemd-timesyncd']);
}

if (options.initialSetup) {
    // purgePackages needs the package to be known to dpkg.
    if ((await listInstalledPackages({ includePartial: true })).has('open-vm-tools')) {
        logger.info('Removing open-vm-tools and unused dependencies...');
        await purgePackages(['open-vm-tools'], { autoremove: true });
    }
}

await markApplied();
logger.success('Base packages installed.');
