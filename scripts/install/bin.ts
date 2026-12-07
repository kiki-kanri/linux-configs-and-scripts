// Usage: sudo scripts/kit/run.sh scripts/install/bin.ts

import { Command } from '@commander-js/extra-typings';
import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';

import * as paths from '../constants/paths';
import { replaceFile } from '../libs/fs';
import { assertRoot } from '../libs/system';

new Command().description('Installs every bin/*.sh to /usr/local/bin.').parse();

assertRoot();
for (const file of (await paths.repo.bin.readdir()).filter((file) => file.endsWith('.sh'))) {
    const name = new Path(file).stem;
    const target = paths.system.localBin.join(name);
    await replaceFile(target, await paths.repo.bin.join(file).readFile(), 0o755);
    logger.success(`${name} installed: ${target.value}`);
}
