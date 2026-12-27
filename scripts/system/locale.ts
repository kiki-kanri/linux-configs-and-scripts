// Usage: sudo scripts/kit/run.sh scripts/system/locale.ts

import { Command } from '@commander-js/extra-typings';
import {
    run,
    runParsed,
} from '@kikiutils/scripts-kit/exec';
import { updateTextFile } from '@kikiutils/scripts-kit/files';
import { isPackageInstalled } from '@kikiutils/scripts-kit/linux/apt';
import { logger } from '@kikiutils/scripts-kit/logger';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

import { installConf } from '../libs/conf';
import { markApplied } from '../libs/state';

// Every display manager's package links its unit here. The default target does not tell: Ubuntu Server's is graphical.target too.
const displayManagerPath = new Path('/etc/systemd/system/display-manager.service');
const locale = 'en_US.UTF-8';
const localeGenPath = new Path('/etc/locale.gen');
const localeGenEntry = `${locale} UTF-8`;

new Command().description(`Sets the system locale to ${locale}. LC_* overrides already in the locale file are kept. For another locale, use dpkg-reconfigure locales. A desktop keeps its language: there the locale is only generated, and SSH sessions to other hosts are set to use C.UTF-8.`).parse();

assertRoot();
if (!await isPackageInstalled('locales')) throw new Error('The locales package is missing; run scripts/install/base-packages.ts first.');

// A prebuilt locale can already be available without being selected for the next package rebuild.
await updateTextFile(
    localeGenPath,
    (config) => {
        const lines = config.split('\n');
        if (lines.at(-1) === '') lines.pop();

        const normalized = lines.map((line) => line.trim().replaceAll(/[ \t]+/g, ' '));
        let index = normalized.indexOf(localeGenEntry);
        if (index === -1) index = normalized.findIndex((line) => line.replace(/^# */, '') === localeGenEntry);
        if (index === -1) lines.push(localeGenEntry);
        else lines[index] = localeGenEntry;

        // Debian's locale-gen reads newline-terminated records.
        return `${lines.join('\n')}\n`;
    },
);

// locale -a prints normalized names such as en_US.utf8.
const { stdout: available } = await runParsed`locale -a`;
if (!available.split('\n').includes(locale.replace('UTF-8', 'utf8'))) {
    logger.info(`Generating ${locale}...`);
    await run`locale-gen --keep-existing`;
}

const desktop = await displayManagerPath.exists();
if (desktop) await installConf('etc/ssh/ssh_config.d/10-linux-configs-locale.conf', 0o644);
else await execa`update-locale LANG=${locale}`;

await markApplied();
logger.success(desktop ? `${locale} is available; the desktop keeps its language, and SSH sessions to other hosts use C.UTF-8.` : `System locale set to ${locale}; new login sessions use it.`);
