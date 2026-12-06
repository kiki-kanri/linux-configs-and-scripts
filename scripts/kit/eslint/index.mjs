// Plain JavaScript because ESLint loads it through Node, which does not run TypeScript from node_modules.

import { plugin } from './plugin.mjs';

/**
 * Rules for scripts run by `run.sh`. Pass the globs of the scripts and their libraries, and separately the globs of the
 * libraries, which may only hold definitions.
 *
 * @param {string[]} [files]
 * @param {string[]} [libraries]
 * @returns {import('eslint').Linter.Config[]} The scripts config.
 */
export function createScriptsConfigs(files = ['scripts/**/*.ts'], libraries = ['scripts/libs/**/*.ts']) {
    return [
        {
            name: 'scripts-kit/scripts',
            files,
            plugins: { 'scripts-kit': plugin },
            rules: { 'scripts-kit/restricted-syntax': 'error' },
        },
        {
            name: 'scripts-kit/libraries',
            files: libraries,
            plugins: { 'scripts-kit': plugin },
            rules: { 'scripts-kit/library-definitions-only': 'error' },
        },
    ];
}
