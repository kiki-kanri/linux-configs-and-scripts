// Usage: sudo scripts/kit/run.sh scripts/system/locale.ts

import { Command } from '@commander-js/extra-typings';
import {
    execaParsed,
    run,
} from '@kikiutils/scripts-kit/exec';
import { isPackageInstalled } from '@kikiutils/scripts-kit/linux/dpkg';
import { logger } from '@kikiutils/scripts-kit/logger';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

import { markApplied } from '../libs/state';

const locale = 'en_US.UTF-8';
const localeGenPath = new Path('/etc/locale.gen');
const localeGenEntry = `${locale} UTF-8`;

new Command().description(`Sets the system locale to ${locale}. LC_* overrides already in the locale file are kept. For another locale, use dpkg-reconfigure locales.`).parse();

assertRoot();
if (!await isPackageInstalled('locales')) throw new Error('The locales package is missing; run scripts/install/base-packages.ts first.');

// A prebuilt locale can already be available without being selected for the next package rebuild.
const config = await localeGenPath.readFile('utf8');
const lines = config.split('\n');
if (lines.at(-1) === '') lines.pop();

const normalized = lines.map((line) => line.trim().replaceAll(/[ \t]+/g, ' '));
let index = normalized.indexOf(localeGenEntry);
if (index === -1) index = normalized.findIndex((line) => line.replace(/^# */, '') === localeGenEntry);
if (index === -1) lines.push(localeGenEntry);
else lines[index] = localeGenEntry;

// Debian's locale-gen reads newline-terminated records.
const updated = `${lines.join('\n')}\n`;
if (updated !== config) await localeGenPath.replaceFile(updated);

// locale -a prints normalized names such as en_US.utf8.
const { stdout: available } = await execaParsed`locale -a`;
if (!available.split('\n').includes(locale.replace('UTF-8', 'utf8'))) {
    logger.info(`Generating ${locale}...`);
    await run`locale-gen --keep-existing`;
}

await execa`update-locale LANG=${locale}`;
await markApplied();
logger.success(`System locale set to ${locale}; new login sessions use it.`);
