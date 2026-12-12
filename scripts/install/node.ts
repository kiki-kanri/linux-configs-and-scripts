// Usage: sudo scripts/kit/run.sh scripts/install/node.ts [--reinstall] [--yes]

import { Command } from '@commander-js/extra-typings';
import {
    run,
    runScript,
} from '@kikiutils/scripts-kit/exec';
import {
    configureAptRepository,
    installPackages,
    updateAptIndex,
} from '@kikiutils/scripts-kit/linux/apt';
import { readSupportedOsRelease } from '@kikiutils/scripts-kit/linux/os';
import { logger } from '@kikiutils/scripts-kit/logger';
import { assertInteractive } from '@kikiutils/scripts-kit/prompt';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

import {
    installConf,
    installFile,
} from '../libs/conf';
import { markApplied } from '../libs/state';

const nodeMajor = 26;
// pnpm-update.timer updates within this major; a new major is taken by changing it and rerunning this script.
const pnpmMajor = 12;

const options = new Command()
    .description(`Installs Node.js ${nodeMajor} from NodeSource, updates npm, installs pnpm ${pnpmMajor} with a daily update timer and runs scripts/security/js-package-managers.ts.`)
    .option('--reinstall', 'install the latest release over an existing installation')
    .option('-y, --yes', 'passed on to security/js-package-managers.ts: replace every user\'s configuration without asking')
    .parse()
    .opts();

assertRoot();
// The last step asks about each user; without a terminal it would fail after everything else was installed.
assertInteractive('pass --yes to replace every user\'s package manager configuration', options.yes);
await readSupportedOsRelease();

const installedVersion = !options.reinstall && Bun.which('node') ? (await execa`node --version`).stdout : undefined;
if (installedVersion && Bun.semver.satisfies(installedVersion, `>=${nodeMajor}`)) {
    logger.info(`Node.js ${installedVersion} is already installed; pass --reinstall to install the latest release.`);
} else {
    logger.info(`Configuring the NodeSource repository for Node.js ${nodeMajor}.x...`);
    await configureAptRepository({
        components: 'main',
        keyChecksum: 'b42e0321dabdc24e892115da705cf061167eac12a317f23d329862d0aa0a271d',
        keyUrl: 'https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key',
        name: 'nodesource',
        pin: {
            packages: 'nodejs',
            priority: 600,
        },
        suite: 'nodistro',
        uri: `https://deb.nodesource.com/node_${nodeMajor}.x`,
    });

    logger.info('Installing Node.js...');
    await updateAptIndex();
    await installPackages(['nodejs'], { reinstall: options.reinstall });
}

logger.info('Updating npm and pnpm...');
// Root's ~/.npmrc, once security/js-package-managers.ts has run, points the prefix at its home directory.
await run`npm install -g --no-audit --prefix /usr --allow-scripts=pnpm npm@latest pnpm@${pnpmMajor}`;
const { stdout: nodeVersion } = await execa`node --version`;
const { stdout: npmVersion } = await execa`npm --version`;
const { stdout: pnpmVersion } = await execa`pnpm --version`;
await installFile(
    new Path('/etc/systemd/system/pnpm-update.service'),
    new TextEncoder().encode(`[Unit]
Description=Update pnpm within major version ${pnpmMajor}
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/bin/npm install -g --no-audit --prefix /usr --allow-scripts=pnpm pnpm@${pnpmMajor}
`),
    0o644,
);

await installConf('etc/systemd/system/pnpm-update.timer', 0o644);
await run`systemctl daemon-reload`;
await run`systemctl --quiet enable --now pnpm-update.timer`;
await runScript('security/js-package-managers.ts', ...options.yes ? ['--yes'] : []);
await markApplied();
logger.success(`Node.js installed: ${nodeVersion}; npm ${npmVersion}; pnpm ${pnpmVersion}`);
