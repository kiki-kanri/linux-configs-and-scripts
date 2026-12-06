// Usage: sudo scripts/kit/run.sh scripts/security/js-package-managers.ts [--yes]

import { Command } from '@commander-js/extra-typings';
import { confirm } from '@inquirer/prompts';
import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';

import { installConf } from '../libs/conf';
import { run } from '../libs/exec';
import { assertRoot } from '../libs/system';
import { listLoginUsers } from '../libs/users';

// npm, pnpm and Bun each read these from the home directory only; none has a system-wide file that every way of
// running them picks up. /etc/skel covers users created later.
const skelDir = new Path('/etc/skel');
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
for (const file of configFiles) await installConf(skelDir.join(file).value.slice(1), 0o644);
for (const { home, name } of await listLoginUsers()) {
    if (!options.yes && !await confirm({ message: `Replace the npm, pnpm and Bun configuration of ${name} (${home.value})?` })) {
        logger.info(`${name}: skipped.`);
        continue;
    }

    // As the user: the files get its ownership, and nothing in its home directory can redirect a write made as root.
    // 0600 as these files are where registry tokens end up.
    for (const file of configFiles) {
        await run`runuser -u ${name} -- install -D -m 0600 ${skelDir.join(file).value} ${home.join(file).value}`;
    }

    logger.success(`${name}: configuration installed.`);
}

logger.info('The environment in /etc/profile.d/js-package-managers.sh applies from the next login.');
