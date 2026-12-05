// Usage: sudo scripts/kit/run.sh scripts/install/node.ts [--reinstall]
// Installs Node.js from the NodeSource apt repository and updates npm; an installed Node.js is kept unless --reinstall.

import { parseArgs } from 'node:util';

import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';
import { cryptoSha256 } from '@kikiutils/shared/crypto-hash';
import { execa } from 'execa';

import { replaceFile } from '../libs/fs';
import {
    assertRoot,
    getLinuxArch,
    readOsRelease,
} from '../libs/system';

const nodeMajor = '26.x';
const keyChecksum = 'b42e0321dabdc24e892115da705cf061167eac12a317f23d329862d0aa0a271d';
const keyPath = new Path('/etc/apt/keyrings/nodesource.asc');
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

const installed = Bun.which('node');
if (installed && !values.reinstall) {
    const { stdout } = await execa('node', ['--version']);
    logger.info(`Node.js is already installed: ${stdout} at ${installed}; use --reinstall to install ${nodeMajor}.`);
} else {
    logger.info(`Configuring the NodeSource repository for Node.js ${nodeMajor}...`);
    const response = await fetch('https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key');
    if (!response.ok) throw new Error(`Failed to download the NodeSource key: HTTP ${response.status}.`);
    const key = new Uint8Array(await response.arrayBuffer());
    if (cryptoSha256(key) !== keyChecksum) {
        throw new Error('NodeSource key SHA-256 mismatch; verify the new key with NodeSource and update keyChecksum.');
    }

    await replaceFile(keyPath, key, 0o644);
    // Setup scripts from before 2024 wrote a one-line source; a second source with another Signed-By breaks apt.
    await new Path('/etc/apt/sources.list.d/nodesource.list').rm({ force: true });
    await replaceFile(
        new Path('/etc/apt/sources.list.d/nodesource.sources'),
        [
            'Types: deb',
            `URIs: https://deb.nodesource.com/node_${nodeMajor}`,
            'Suites: nodistro',
            'Components: main',
            `Architectures: ${arch}`,
            `Signed-By: ${keyPath.value}`,
            '',
        ].join('\n'),
        0o644,
    );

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
