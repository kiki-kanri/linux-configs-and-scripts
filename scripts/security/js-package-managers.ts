// Usage: sudo scripts/kit/run.sh scripts/security/js-package-managers.ts [--yes]

import { Command } from '@commander-js/extra-typings';
import {
    listLoginUsers,
    writeFileAsUser,
} from '@kikiutils/scripts-kit/linux/users';
import { logger } from '@kikiutils/scripts-kit/logger';
import {
    assertInteractive,
    confirm,
} from '@kikiutils/scripts-kit/prompt';
import { assertRoot } from '@kikiutils/scripts-kit/system';

import * as paths from '../constants/paths';
import { installConf } from '../libs/conf';
import { markApplied } from '../libs/state';

// npm, pnpm and Bun each read these from the home directory only; none has a system-wide file that every way of running them picks up. /etc/skel covers users created later.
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
assertInteractive('pass --yes to replace the files of every user', options.yes);
await installConf('etc/profile.d/js-package-managers.sh', 0o644);
// 0600 as these files are where registry tokens end up; useradd keeps the mode of the skel copy.
for (const file of configFiles) await installConf(`etc/skel/${file}`, 0o600);
for (const { home, name } of await listLoginUsers()) {
    if (
        !await confirm({
            message: `Replace the npm, pnpm and Bun configuration of ${name} (${home.value})?`,
            yes: options.yes,
        })
    ) {
        logger.info(`${name}: skipped.`);
        continue;
    }

    // Read as root and passed in: the user may be unable to read the repository or the skel copy.
    for (const file of configFiles) await writeFileAsUser(name, home.join(file), await paths.repo.confDir.join('etc/skel', file).readFile(), 0o600);

    logger.success(`${name}: configuration installed.`);
}

await markApplied();
logger.success('Package manager configuration installed: the environment in /etc/profile.d/js-package-managers.sh applies from the next login.');
