// Usage: sudo scripts/kit/run.sh scripts/install/bin.ts

import { Command } from '@commander-js/extra-typings';
import { logger } from '@kikiutils/scripts-kit/logger';
import { assertRoot } from '@kikiutils/scripts-kit/system';

import { listBinFiles } from '../libs/bin';
import { installFile } from '../libs/conf';
import { markApplied } from '../libs/state';

new Command().description('Installs every bin/*.sh to /usr/local/bin.').parse();

assertRoot();
for (const { source, target } of await listBinFiles()) {
    await installFile(target, await source.readFile(), 0o755);
    logger.success(`${source.stem} installed: ${target.value}`);
}

await markApplied();
