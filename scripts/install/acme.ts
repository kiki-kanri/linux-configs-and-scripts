// Usage: sudo scripts/kit/run.sh scripts/install/acme.ts --email <address>
// Rerunning updates acme.sh and keeps existing certificates and the account.

import { mkdtemp } from 'node:fs/promises';
import {
    homedir,
    tmpdir,
} from 'node:os';
import { parseArgs } from 'node:util';

import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';

import { updateAptIndex } from '../libs/apt';
import { run } from '../libs/exec';
import { assertRoot } from '../libs/system';

const { values } = parseArgs({
    options: {
        email: {
            short: 'e',
            type: 'string',
        },
    },
});

const acmeBin = new Path(homedir(), '.acme.sh', 'acme.sh');

if (!values.email || !/^[^\s@]+@[^\s@][^\s.@]*\.[^\s@]+$/.test(values.email)) {
    throw new Error('Pass the ACME account email with --email <address>.');
}

assertRoot();
if (!Bun.which('crontab')) {
    logger.info('Installing cron for acme.sh renewals...');
    await updateAptIndex();
    await run`apt-get install -y cron`;
}

const cloneDir = new Path(await mkdtemp(new Path(tmpdir(), 'acme.sh-').value));
try {
    logger.info('Cloning acme.sh...');
    await run`git clone --depth=1 https://github.com/acmesh-official/acme.sh.git ${cloneDir.value}`;

    logger.info(`Installing acme.sh for ${values.email}...`);
    // The installer copies itself from its working directory.
    await run({ cwd: cloneDir.value })`./acme.sh --install -m ${values.email}`;
} finally {
    await cloneDir.rm({
        force: true,
        recursive: true,
    });
}

logger.info('Setting Let\'s Encrypt as the default CA...');
await run`${acmeBin.value} --set-default-ca --server letsencrypt`;
logger.info('Enabling acme.sh auto-upgrade...');
await run`${acmeBin.value} --upgrade --auto-upgrade`;
logger.success(`acme.sh installed: ${acmeBin.value}`);
