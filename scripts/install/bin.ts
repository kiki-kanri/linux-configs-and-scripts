// Usage: sudo scripts/kit/run.sh scripts/install/bin.ts

import { Command } from '@commander-js/extra-typings';
import { logger } from '@kikiutils/scripts-kit/logger';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';

import * as paths from '../constants/paths';
import { markApplied } from '../libs/state';

new Command().description('Installs every bin/*.sh to /usr/local/bin.').parse();

assertRoot();
for (const file of (await paths.repo.bin.readdir()).filter((file) => file.endsWith('.sh'))) {
    const name = new Path(file).stem;
    const target = paths.system.localBin.join(name);
    await target.replaceFile(await paths.repo.bin.join(file).readFile(), 0o755);
    logger.success(`${name} installed: ${target.value}`);
}

await markApplied();
