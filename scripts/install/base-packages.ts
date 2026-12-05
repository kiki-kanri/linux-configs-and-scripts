// Usage: sudo scripts/kit/run.sh scripts/install/base-packages.ts [--initial-setup]

import { parseArgs } from 'node:util';

import { logger } from '@kikiutils/scripts-kit/logger';

import { updateAptIndex } from '../libs/apt';
import { run } from '../libs/exec';
import {
    assertRoot,
    readSupportedOsRelease,
} from '../libs/system';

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

const { values } = parseArgs({ options: { 'initial-setup': { type: 'boolean' } } });

assertRoot();
const { release } = await readSupportedOsRelease();
logger.info('Updating the package index...');
await updateAptIndex();
if (values['initial-setup']) {
    logger.info('Upgrading installed packages...');
    await run`apt-get upgrade -y`;
}

logger.info('Installing base packages...');
await run`apt-get install -y --no-install-recommends ${basePackages} ${release === 'debian:13' ? [] : ['software-properties-common']}`;
if (values['initial-setup']) {
    logger.info('Removing open-vm-tools and unused dependencies...');
    await run`apt-get remove -y --auto-remove --purge open-vm-tools`;
}

logger.success('Base packages installed');
