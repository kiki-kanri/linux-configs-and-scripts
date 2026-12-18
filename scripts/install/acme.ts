// Usage: sudo scripts/kit/run.sh scripts/install/acme.ts [--email <address>]

import { tmpdir } from 'node:os';

import { Command } from '@commander-js/extra-typings';
import { run } from '@kikiutils/scripts-kit/exec';
import {
    installPackages,
    updateAptIndex,
} from '@kikiutils/scripts-kit/linux/apt';
import { logger } from '@kikiutils/scripts-kit/logger';
import { resolveValue } from '@kikiutils/scripts-kit/prompt';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';

import * as paths from '../constants/paths';
import { markApplied } from '../libs/state';

const options = new Command()
    .description('Installs acme.sh. Rerunning updates acme.sh and keeps existing certificates and the account.')
    .option('-e, --email <address>', 'ACME account email; without it, a terminal asks')
    .parse()
    .opts();

assertRoot();
const email = await resolveValue({
    message: 'ACME account email',
    validate: (value) => /^[^\s@]+@[^\s@][^\s.@]*\.[^\s@]+$/.test(value) ? undefined : 'Not an email address.',
    value: options.email,
});

const missingPackages = [
    ...Bun.which('crontab') ? [] : ['cron'],
    ...Bun.which('git') ? [] : ['git'],
];

if (missingPackages.length > 0) {
    logger.info(`Installing ${missingPackages.join(' and ')} for acme.sh...`);
    await updateAptIndex();
    // With recommends: git's ca-certificates is what lets the HTTPS clone below verify GitHub.
    await installPackages(missingPackages, { recommends: true });
}

{
    await using cloneDir = await Path.mkdtempDisposable(new Path(tmpdir(), 'acme.sh-'));
    logger.info('Cloning acme.sh...');
    await run`git clone --depth=1 https://github.com/acmesh-official/acme.sh.git ${cloneDir.value}`;

    logger.info(`Installing acme.sh for ${email}...`);
    // The installer copies itself from its working directory.
    await run({ cwd: cloneDir.value })`./acme.sh --install -m ${email}`;
}

logger.info('Setting Let\'s Encrypt as the default CA...');
await run`${paths.acmeBinPath.value} --set-default-ca --server letsencrypt`;
logger.info('Enabling acme.sh auto-upgrade...');
await run`${paths.acmeBinPath.value} --upgrade --auto-upgrade`;
await markApplied();
logger.success(`acme.sh installed: ${paths.acmeBinPath.value}`);
