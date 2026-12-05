// Usage: sudo scripts/kit/run.sh scripts/install/ufw-docker.ts
// Installs ufw-docker so UFW also filters ports Docker publishes, which otherwise bypass UFW. New connections to
// containers are dropped unless allowed with `ufw route allow` (`ufw-docker allow` writes such rules), except from
// 172.16.0.0/12 and 192.168.0.0/16. UFW must be active and Docker installed.

import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

import { downloadVerified } from '../libs/download';
import { replaceFile } from '../libs/fs';
import { assertRoot } from '../libs/system';

// Pinned because upstream has no releases; update both together after reviewing the diff.
const commit = '020a8699f95592561f254d8d4ad1bb40d401dfc7';
const checksum = '643e56b080567c567b4aa28650196849b2a2da5dd0473fd3e5216b0886035ab0';

// The default list also trusts 10.0.0.0/8, which on cloud VMs includes other hosts in the same VPC. Docker's default
// address pools are inside these ranges, so containers still get the deny rules. fd00::/8 is the upstream IPv6 default.
const trustedSubnets = [
    '172.16.0.0/12',
    '192.168.0.0/16',
    'fd00::/8',
];

const binPath = new Path('/usr/local/bin/ufw-docker');
const rulesFiles = [
    new Path('/etc/ufw/after.rules'),
    new Path('/etc/ufw/after6.rules'),
];

assertRoot();
if (!Bun.which('docker')) throw new Error('Docker is not installed; run scripts/install/docker.ts first.');
const { stdout: ufwStatus } = await execa('ufw', ['status']);
if (!ufwStatus.startsWith('Status: active')) throw new Error('UFW is not active; allow SSH, run `ufw enable`, then rerun.');

logger.info(`Downloading ufw-docker ${commit.slice(0, 7)}...`);
const script = await downloadVerified(`https://raw.githubusercontent.com/chaifeng/ufw-docker/${commit}/ufw-docker`, checksum, 'ufw-docker');
await replaceFile(binPath, script, 0o755);

const readRules = async () => await Promise.all(rulesFiles.map(async (file) => await file.readFile('utf8')));
const before = await readRules();
logger.info('Writing the UFW rules for Docker...');
await execa(
    binPath.value,
    [
        'install',
        '--docker-subnets',
        ...trustedSubnets,
    ],
    { stdio: 'inherit' },
);

const after = await readRules();
if (after.some((rules, index) => rules !== before[index])) {
    logger.info('Restarting UFW to load the new rules...');
    await execa(
        'systemctl',
        [
            'restart',
            'ufw',
        ],
        { stdio: 'inherit' },
    );
} else {
    logger.info('The UFW rules for Docker are up to date.');
}

logger.success(`ufw-docker installed: ${binPath.value}`);
