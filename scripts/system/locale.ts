// Usage: sudo scripts/kit/run.sh scripts/system/locale.ts
// Generates en_US.UTF-8 and sets it as the system LANG. LC_* overrides already in the locale file are kept. For another
// locale, use `dpkg-reconfigure locales`.

import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

import { isPackageInstalled } from '../libs/dpkg';
import { replaceFile } from '../libs/fs';
import { assertRoot } from '../libs/system';

const locale = 'en_US.UTF-8';
const localeGenPath = new Path('/etc/locale.gen');

assertRoot();
if (!await isPackageInstalled('locales')) throw new Error('The locales package is missing; run scripts/install/base-packages.ts first.');

// A prebuilt locale can already be available without being selected for the next package rebuild.
const config = await localeGenPath.readFile('utf8');
const entry = `${locale} UTF-8`;
const lines = config.split('\n');
if (lines.at(-1) === '') lines.pop();

const normalized = lines.map((line) => line.trim().replaceAll(/[ \t]+/g, ' '));
let index = normalized.indexOf(entry);
if (index === -1) index = normalized.findIndex((line) => line.replace(/^# */, '') === entry);
if (index === -1) lines.push(entry);
else lines[index] = entry;

// Debian's locale-gen reads newline-terminated records.
const updated = `${lines.join('\n')}\n`;
if (updated !== config) await replaceFile(localeGenPath, updated, (await localeGenPath.stat()).mode & 0o777);

// locale -a prints normalized names such as en_US.utf8.
const { stdout: available } = await execa('locale', ['-a']);
if (!available.split('\n').includes('en_US.utf8')) {
    logger.info(`Generating ${locale}...`);
    await execa('locale-gen', ['--keep-existing'], { stdio: 'inherit' });
}

await execa('update-locale', [`LANG=${locale}`]);
logger.success(`System locale set to ${locale}; new login sessions use it.`);
