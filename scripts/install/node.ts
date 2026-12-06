// Usage: sudo scripts/kit/run.sh scripts/install/node.ts [--reinstall]

import { Command } from '@commander-js/extra-typings';
import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

import {
    configureAptRepository,
    updateAptIndex,
} from '../libs/apt';
import { run } from '../libs/exec';
import { replaceFile } from '../libs/fs';
import {
    assertRoot,
    getDebianArch,
    readSupportedOsRelease,
} from '../libs/system';

const nodeMajor = 26;
const options = new Command()
    .description(`Installs Node.js ${nodeMajor} from NodeSource and updates npm.`)
    .option('--reinstall', 'reinstall an existing installation')
    .parse()
    .opts();

assertRoot();
const arch = getDebianArch();
await readSupportedOsRelease();

const installedVersion = !options.reinstall && Bun.which('node') ? (await execa`node --version`).stdout : undefined;
if (installedVersion && Bun.semver.satisfies(installedVersion, `>=${nodeMajor}`)) {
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

    await replaceFile(
        new Path('/etc/apt/preferences.d/nodejs'),
        'Package: nodejs\nPin: origin deb.nodesource.com\nPin-Priority: 600\n',
        0o644,
    );

    logger.info('Installing Node.js...');
    await updateAptIndex();
    await run`apt-get install -y ${options.reinstall ? ['--reinstall'] : []} nodejs`;
}

logger.info('Updating npm...');
await run`npm install -g npm@latest`;
const { stdout: nodeVersion } = await execa`node --version`;
const { stdout: npmVersion } = await execa`npm --version`;
logger.success(`Node.js installed: Node.js ${nodeVersion}; npm ${npmVersion}`);
