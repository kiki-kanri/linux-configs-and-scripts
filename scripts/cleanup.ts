// Usage: sudo scripts/kit/run.sh scripts/cleanup.ts [--force] [name...]
// Removes what earlier versions of these scripts installed and was later dropped. Each scripts/cleanup/<name>.ts is one
// item; without names, every item still present is removed. --force skips each item's safety check, so pass a name.

import { parseArgs } from 'node:util';

import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';

import type { CleanupTask } from './libs/cleanup';
import { assertRoot } from './libs/system';

const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { force: { type: 'boolean' } },
});

const itemsDir = new Path(import.meta.dir, 'cleanup');
const available = (await itemsDir.readdir()).filter((file) => file.endsWith('.ts')).map((file) => file.slice(0, -3)).sort();
const unknown = positionals.filter((name) => !available.includes(name));
if (unknown.length > 0) throw new Error(`Unknown cleanup items: ${unknown.join(', ')}. Available: ${available.join(', ')}.`);

assertRoot();
for (const name of positionals.length > 0 ? positionals : available) {
    const { task } = await import(itemsDir.join(`${name}.ts`).value) as { task: CleanupTask };
    if (!await task.isPresent()) {
        logger.info(`${name}: nothing to remove.`);
        continue;
    }

    logger.info(`${name}: removing ${task.description}...`);
    await task.remove({ force: values.force ?? false });
    logger.success(`${name}: removed.`);
}
