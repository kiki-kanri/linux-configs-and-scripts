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
