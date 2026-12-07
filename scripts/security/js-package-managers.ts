// Usage: sudo scripts/kit/run.sh scripts/security/js-package-managers.ts [--yes]

import { Command } from '@commander-js/extra-typings';
import { confirm } from '@inquirer/prompts';
import { logger } from '@kikiutils/scripts-kit/logger';
import { execa } from 'execa';

import * as paths from '../constants/paths';
import { installConf } from '../libs/conf';
import { assertRoot } from '../libs/system';
import { listLoginUsers } from '../libs/users';

// npm, pnpm and Bun each read these from the home directory only; none has a system-wide file that every way of
// running them picks up. /etc/skel covers users created later.
const configFiles = [
    '.bunfig.toml',
    '.config/pnpm/config.yaml',
    '.npmrc',
];

const options = new Command()
    .description('Installs the npm, pnpm and Bun configuration (release cooldown, no telemetry, per-user npm prefix) into /etc/skel and the home directory of root and every regular user, replacing their existing files.')
    .option('-y, --yes', 'replace the files of every user without asking')
    .parse()
    .opts();

assertRoot();
if (!options.yes && !process.stdin.isTTY) throw new Error('No terminal to ask on; pass --yes to replace the files of every user.');
await installConf('etc/profile.d/js-package-managers.sh', 0o644);
// 0600 as these files are where registry tokens end up; useradd keeps the mode of the skel copy.
for (const file of configFiles) await installConf(`etc/skel/${file}`, 0o600);
for (const { home, name } of await listLoginUsers()) {
    if (!options.yes && !await confirm({ message: `Replace the npm, pnpm and Bun configuration of ${name} (${home.value})?` })) {
        logger.info(`${name}: skipped.`);
        continue;
    }

    // Passed in by root, since the user cannot read the skel copy. cat reads standard input directly: execa connects it
    // through a socket, which /dev/stdin cannot reopen.
    for (const file of configFiles) {
        await execa({ input: await paths.repo.conf.join('etc/skel', file).readFile() })`runuser -u ${name} -- sh -c ${'mkdir -p -- "$(dirname -- "$1")" && cat >"$1" && chmod 600 -- "$1"'} sh ${home.join(file).value}`;
    }

    logger.success(`${name}: configuration installed.`);
}

logger.success('Package manager configuration installed: the environment in /etc/profile.d/js-package-managers.sh applies from the next login.');
