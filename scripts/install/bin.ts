// Usage: sudo scripts/kit/run.sh scripts/install/bin.ts [name...]
// Installs bin/<name>.sh as /usr/local/bin/<name>; without names, installs every command in bin/.

import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';

import { replaceFile } from '../libs/fs';
import { assertRoot } from '../libs/system';

const sourceDir = new Path(import.meta.dir, '..', '..', 'bin');
const targetDir = new Path('/usr/local/bin');

const available = (await sourceDir.readdir()).filter((file) => file.endsWith('.sh')).map((file) => new Path(file).stem);
const names = process.argv.slice(2);
const unknown = names.filter((name) => !available.includes(name));
if (unknown.length > 0) throw new Error(`Unknown commands: ${unknown.join(', ')}. Available: ${available.join(', ')}.`);

assertRoot();
for (const name of names.length > 0 ? names : available) {
    const target = targetDir.join(name);
    await replaceFile(target, await sourceDir.join(`${name}.sh`).readFile(), 0o755);
    logger.success(`Installed ${name}: ${target.value}`);
}
