// Usage: sudo scripts/kit/run.sh scripts/install/acme.ts --email <address>

import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';

import { Command } from '@commander-js/extra-typings';
import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';

import * as paths from '../constants/paths';
import { updateAptIndex } from '../libs/apt';
import { run } from '../libs/exec';
import { assertRoot } from '../libs/system';

const options = new Command()
    .description('Installs acme.sh. Rerunning updates acme.sh and keeps existing certificates and the account.')
    .requiredOption('-e, --email <address>', 'ACME account email')
    .parse()
    .opts();

if (!/^[^\s@]+@[^\s@][^\s.@]*\.[^\s@]+$/.test(options.email)) throw new Error(`Invalid ACME account email: ${options.email}.`);

assertRoot();
const missingPackages = [
    ...Bun.which('crontab') ? [] : ['cron'],
    ...Bun.which('git') ? [] : ['git'],
];

if (missingPackages.length > 0) {
    logger.info(`Installing ${missingPackages.join(' and ')} for acme.sh...`);
    await updateAptIndex();
    await run`apt-get install -y ${missingPackages}`;
}

const cloneDir = new Path(await mkdtemp(new Path(tmpdir(), 'acme.sh-').value));
try {
    logger.info('Cloning acme.sh...');
    await run`git clone --depth=1 https://github.com/acmesh-official/acme.sh.git ${cloneDir.value}`;

    logger.info(`Installing acme.sh for ${options.email}...`);
    // The installer copies itself from its working directory.
    await run({ cwd: cloneDir.value })`./acme.sh --install -m ${options.email}`;
} finally {
    await cloneDir.rm({
        force: true,
        recursive: true,
    });
}

logger.info('Setting Let\'s Encrypt as the default CA...');
await run`${paths.acme.bin.value} --set-default-ca --server letsencrypt`;
logger.info('Enabling acme.sh auto-upgrade...');
await run`${paths.acme.bin.value} --upgrade --auto-upgrade`;
logger.success(`acme.sh installed: ${paths.acme.bin.value}`);
