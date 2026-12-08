import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

import { logger } from './logger';

/**
 * For commands whose output is parsed: forces untranslated messages, since tools such as ufw follow the system locale. Output shown to the user keeps the user's locale, so use `run` or plain execa there.
 */
export const execaParsed = execa({
    env: {
        LANGUAGE: 'C',
        LC_ALL: 'C.UTF-8',
    },
});

/** For commands whose output goes straight to the terminal. */
export const run = execa({ stdio: 'inherit' });

// Downstream, kit sits at scripts/kit.
const scriptsDir = new Path(import.meta.dir, '..', '..');

/** Runs another entry script with the same Bun, given relative to scripts/. */
export async function runScript(script: string, ...args: string[]) {
    logger.info(`Running ${script}...`);
    await run`${process.execPath} ${scriptsDir.join(script).value} ${args}`;
}
