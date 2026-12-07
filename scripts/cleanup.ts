// Usage: sudo scripts/kit/run.sh scripts/cleanup.ts [--force] [name...]

import { Command } from '@commander-js/extra-typings';
import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';
import { difference } from 'es-toolkit';

import type { CleanupTask } from './libs/cleanup';
import { assertRoot } from './libs/system';

const itemsDir = new Path(import.meta.dir, 'cleanup');
const program = new Command()
    .description('Removes what earlier versions of these scripts installed and was later dropped. Each scripts/cleanup/<name>.ts is one item.')
    .argument('[names...]', 'items to remove; without names, every item still present')
    .option('--force', 'skip each item\'s safety check, so pass a name')
    .parse();

const [names] = program.processedArgs;
const options = program.opts();

const available = (await itemsDir.readdir()).filter((file) => file.endsWith('.ts')).map((file) => new Path(file).stem).sort();
const unknown = difference(names, available);
if (unknown.length > 0) throw new Error(`Unknown cleanup items: ${unknown.join(', ')}. Available: ${available.join(', ')}.`);

if (options.force && names.length === 0) throw new Error('--force skips each item\'s safety check; name the items to force, for example: scripts/cleanup.ts --force <name>.');

assertRoot();
const failed: string[] = [];
for (const name of names.length > 0 ? names : available) {
    try {
        const { task } = await import(itemsDir.join(`${name}.ts`).value) as { task: CleanupTask };
        if (!await task.isPresent()) {
            logger.info(`${name}: nothing to remove.`);
            continue;
        }

        logger.info(`${name}: removing ${task.description}...`);
        await task.remove({ force: options.force ?? false });
        logger.success(`${name}: removed.`);
    } catch (error) {
        failed.push(name);
        logger.error(`${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
}

if (failed.length > 0) throw new Error(`Cleanup failed for: ${failed.join(', ')}. Fix the errors above and rerun with those names.`);
