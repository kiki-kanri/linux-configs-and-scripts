// Usage: bun <kit>/bin/lint-shell.ts [--fix] [--exclude <path>...]

import { Command } from '@commander-js/extra-typings';
import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

const options = new Command()
    .description('Checks every shell script Git does not ignore with shellcheck and shfmt, and the Bash ones for the shebang and options they must set.')
    .option('--fix', 'format the scripts with shfmt before checking them')
    .option('--exclude <paths...>', 'paths to skip, relative to the repository root', [])
    .parse()
    .opts();

// The repository that holds the kit, wherever it is mounted and whatever directory the command was started from.
const { stdout: rootDir } = await execa({ cwd: import.meta.dir })`git rev-parse --show-toplevel`;
const run = execa({
    cwd: rootDir,
    reject: false,
    stdio: 'inherit',
});

const { stdout: listed } = await execa({ cwd: rootDir })`git ls-files -z --cached --others --exclude-standard -- *.sh ${options.exclude.map((path) => `:!${path}`)}`;
const files: string[] = [];
// A tracked file deleted from the working tree is still listed.
for (const file of listed.split('\0').filter(Boolean)) if (await new Path(rootDir, file).exists()) files.push(file);

const commands = options.fix
    ? [
        [
            'shfmt',
            '-w',
        ],
        ['shellcheck'],
    ]
    : [
        ['shellcheck'],
        [
            'shfmt',
            '-d',
        ],
    ];

for (const command of files.length > 0 ? commands : []) {
    // The tool has already printed its findings.
    if ((await run`${command} ${files}`).failed) throw new Error(`${command[0]} failed on the shell scripts.`);
}

// Scripts for another shell, such as the POSIX sh run.sh, set their own options.
const unsafe: string[] = [];
for (const file of files) {
    const lines = (await new Path(rootDir, file).readFile('utf8')).split('\n');
    if (!/^#!.*\bbash\b/.test(lines[0]!)) continue;
    if (lines[0] !== '#!/usr/bin/env bash' || !lines.includes('set -euo pipefail') || !lines.includes('shopt -s inherit_errexit')) unsafe.push(file);
}

if (unsafe.length > 0) {
    throw new Error(`Bash scripts must start with "#!/usr/bin/env bash", which finds the Homebrew Bash on macOS, and run "set -euo pipefail" and "shopt -s inherit_errexit": ${unsafe.join(', ')}.`);
}
