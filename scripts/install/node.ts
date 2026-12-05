// Usage: sudo scripts/kit/run.sh scripts/install/node.ts [--reinstall]
// Keeps an installed Node.js at or above the configured major unless --reinstall, then updates npm.

import { parseArgs } from 'node:util';

import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

import { configureAptRepository } from '../libs/apt';
import { replaceFile } from '../libs/fs';
import {
    assertRoot,
    getLinuxArch,
    readOsRelease,
} from '../libs/system';

const nodeMajor = 26;
const supportedReleases = new Set([
    'debian:12',
    'debian:13',
    'ubuntu:24.04',
    'ubuntu:26.04',
    'ubuntu:26.10',
]);

const { values } = parseArgs({ options: { reinstall: { type: 'boolean' } } });
assertRoot();
const arch = getLinuxArch() === 'x64' ? 'amd64' : 'arm64';
const osRelease = await readOsRelease();
if (!supportedReleases.has(`${osRelease.id}:${osRelease.versionId}`)) {
    throw new Error(`Unsupported operating system release: ${osRelease.prettyName}.`);
}

const installedVersion = !values.reinstall && Bun.which('node') ? (await execa('node', ['--version'])).stdout : undefined;
if (installedVersion && Number.parseInt(installedVersion.slice(1), 10) >= nodeMajor) {
    logger.info(`Node.js ${installedVersion} is already installed; use --reinstall to reinstall it.`);
} else {
    logger.info(`Configuring the NodeSource repository for Node.js ${nodeMajor}.x...`);
    await configureAptRepository({
        architecture: arch,
        components: 'main',
        keyChecksum: 'b42e0321dabdc24e892115da705cf061167eac12a317f23d329862d0aa0a271d',
        keyUrl: 'https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key',
        name: 'nodesource',
        suite: 'nodistro',
        uri: `https://deb.nodesource.com/node_${nodeMajor}.x`,
    });

    // Prefers NodeSource over the distribution's nodejs package.
    await replaceFile(
        new Path('/etc/apt/preferences.d/nodejs'),
        'Package: nodejs\nPin: origin deb.nodesource.com\nPin-Priority: 600\n',
        0o644,
    );

    const apt = execa({ stdio: 'inherit' });
    logger.info('Installing Node.js...');
    // Without --error-on=any, a failed NodeSource fetch still exits 0 and apt installs the distribution's nodejs.
    await apt(
        'apt-get',
        [
            'update',
            '--error-on=any',
        ],
    );

    await apt(
        'apt-get',
        [
            'install',
            '-y',
            ...values.reinstall ? ['--reinstall'] : [],
            'nodejs',
        ],
    );
}

logger.info('Updating npm...');
await execa(
    'npm',
    [
        'install',
        '-g',
        'npm@latest',
    ],
    { stdio: 'inherit' },
);

const { stdout: nodeVersion } = await execa('node', ['--version']);
const { stdout: npmVersion } = await execa('npm', ['--version']);
logger.success(`Node.js setup complete: Node.js ${nodeVersion}; npm ${npmVersion}`);
