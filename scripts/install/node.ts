// Usage: sudo scripts/kit/run.sh scripts/install/node.ts [--reinstall] [--yes]

import { Command } from '@commander-js/extra-typings';
import {
    run,
    runScript,
} from '@kikiutils/scripts-kit/exec';
import {
    configureAptRepository,
    updateAptIndex,
} from '@kikiutils/scripts-kit/linux/apt';
import {
    getDebianArch,
    readSupportedOsRelease,
} from '@kikiutils/scripts-kit/linux/system';
import { logger } from '@kikiutils/scripts-kit/logger';
import { assertCanConfirm } from '@kikiutils/scripts-kit/prompt';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

import { markApplied } from '../libs/state';

const nodeMajor = 26;

const options = new Command()
    .description(`Installs Node.js ${nodeMajor} from NodeSource, updates npm and runs scripts/security/js-package-managers.ts.`)
    .option('--reinstall', 'install the latest release over an existing installation')
    .option('-y, --yes', 'passed on to security/js-package-managers.ts: replace every user\'s configuration without asking')
    .parse()
    .opts();

assertRoot();
// The last step asks about each user; without a terminal it would fail after everything else was installed.
assertCanConfirm(options.yes, 'replace every user\'s package manager configuration');
const arch = getDebianArch();
await readSupportedOsRelease();

const installedVersion = !options.reinstall && Bun.which('node') ? (await execa`node --version`).stdout : undefined;
if (installedVersion && Bun.semver.satisfies(installedVersion, `>=${nodeMajor}`)) {
    logger.info(`Node.js ${installedVersion} is already installed; pass --reinstall to install the latest release.`);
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

    await new Path('/etc/apt/preferences.d/nodejs').replaceFile(
        'Package: nodejs\nPin: origin deb.nodesource.com\nPin-Priority: 600\n',
        0o644,
    );

    logger.info('Installing Node.js...');
    await updateAptIndex();
    await run`apt-get install -y ${options.reinstall ? ['--reinstall'] : []} nodejs`;
}

logger.info('Updating npm...');
// Root's ~/.npmrc, once security/js-package-managers.ts has run, points the prefix at its home directory.
await run`npm install -g --no-audit --prefix /usr npm@latest`;
const { stdout: nodeVersion } = await execa`node --version`;
const { stdout: npmVersion } = await execa`npm --version`;
await runScript('security/js-package-managers.ts', ...options.yes ? ['--yes'] : []);
await markApplied();
logger.success(`Node.js installed: ${nodeVersion}; npm ${npmVersion}`);
