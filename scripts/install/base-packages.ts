// Usage: sudo scripts/kit/run.sh scripts/install/base-packages.ts [--initial-setup]
// Installs the base apt packages; --initial-setup also upgrades installed packages and removes open-vm-tools.

import { parseArgs } from 'node:util';

import { logger } from '@kikiutils/scripts-kit/logger';
import { execa } from 'execa';

import {
    assertRoot,
    readOsRelease,
} from '../libs/system';

const basePackages = [
    'acl',
    'bash-completion',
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

// Debian 13 replaced dnsutils and dropped software-properties-common.
const releasePackages: Record<string, string[]> = {
    'debian:12': [
        'dnsutils',
        'software-properties-common',
    ],
    'debian:13': ['bind9-dnsutils'],
    'ubuntu:24.04': [
        'dnsutils',
        'software-properties-common',
    ],
    'ubuntu:26.04': [
        'dnsutils',
        'software-properties-common',
    ],
    'ubuntu:26.10': [
        'dnsutils',
        'software-properties-common',
    ],
};

const { values } = parseArgs({ options: { 'initial-setup': { type: 'boolean' } } });
assertRoot();
const osRelease = await readOsRelease();
const packages = releasePackages[`${osRelease.id}:${osRelease.versionId}`];
if (!packages) throw new Error(`Unsupported operating system release: ${osRelease.prettyName}.`);
const apt = execa({ stdio: 'inherit' });
logger.info('Updating the package index...');
await apt(
    'apt-get',
    [
        'update',
        '--error-on=any',
    ],
);

if (values['initial-setup']) {
    logger.info('Upgrading installed packages...');
    await apt(
        'apt-get',
        [
            'upgrade',
            '-y',
        ],
    );
}

logger.info('Installing base packages...');
await apt(
    'apt-get',
    [
        'install',
        '-y',
        '--no-install-recommends',
        ...basePackages,
        ...packages,
    ],
);

if (values['initial-setup']) {
    logger.info('Removing open-vm-tools and unused dependencies...');
    await apt(
        'apt-get',
        [
            'remove',
            '-y',
            '--auto-remove',
            '--purge',
            'open-vm-tools',
        ],
    );
}

logger.success('Base packages installed');
