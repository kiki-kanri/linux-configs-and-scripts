import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

/**
 * For commands whose output is parsed: forces untranslated messages, since tools such as ufw follow the system locale.
 * Output shown to the user keeps the user's locale, so use `run` or plain execa there.
 */
export const execaParsed = execa({
    env: {
        LANGUAGE: 'C',
        LC_ALL: 'C.UTF-8',
    },
});

export const run = execa({ stdio: 'inherit' });

const scriptsDir = new Path(import.meta.dir, '..');

/** Runs another entry script with the Bun that runs this one. */
export async function runScript(script: string, ...args: string[]) {
    logger.info(`Running ${script}...`);
    await run`${process.execPath} ${scriptsDir.join(script).value} ${args}`;
}
