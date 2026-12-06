// Usage: sudo scripts/kit/run.sh scripts/security/js-package-managers.ts [--yes]

import { Command } from '@commander-js/extra-typings';
import { confirm } from '@inquirer/prompts';
import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

import * as paths from '../constants/paths';
import { installConf } from '../libs/conf';
import { execaParsed } from '../libs/exec';
import { assertRoot } from '../libs/system';

// npm, pnpm and Bun each read these from the home directory only; none has a system-wide file that every way of
// running them picks up. /etc/skel covers users created later.
const skelDir = new Path('/etc/skel');
const skelConfDir = paths.repo.conf.join('etc/skel');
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

async function listUsers() {
    const users: Array<{ home: string; name: string }> = [];
    const { stdout } = await execaParsed`getent passwd`;
    for (const line of stdout.split('\n')) {
        const [
            name, , uid, , , home,
            shell,
        ] = line.split(':');

        // Regular accounts start at 1000; 65534 is nobody.
        if (uid !== '0' && (Number(uid) < 1000 || Number(uid) >= 60000)) continue;
        if (shell!.endsWith('/nologin') || shell!.endsWith('/false')) continue;
        if (!await new Path(home!).isDirectory()) continue;
        users.push({
            home: home!,
            name: name!,
        });
    }

    return users;
}

assertRoot();
if (!options.yes && !process.stdin.isTTY) throw new Error('No terminal to ask on; pass --yes to replace the files of every user.');
await installConf('etc/profile.d/js-package-managers.sh', 0o644);
for (const file of configFiles) await installConf(skelDir.join(file).value.slice(1), 0o644);
for (const { home, name } of await listUsers()) {
    if (!options.yes && !await confirm({ message: `Replace the npm, pnpm and Bun configuration of ${name} (${home})?` })) {
        logger.info(`${name}: skipped.`);
        continue;
    }

    // As the user: the files get its ownership, and nothing in its home directory can redirect a write made as root.
    // The content comes through stdin since earlier versions left /etc/skel readable by root only. 0600 as these
    // files are where registry tokens end up.
    for (const file of configFiles) {
        await execa({
            input: await skelConfDir.join(file).readFile(),
            stdio: [
                'pipe',
                'inherit',
                'inherit',
            ],
        })`runuser -u ${name} -- sh -c ${'install -D -m 0600 /dev/null "$1" && cat >"$1"'} sh ${new Path(home, file).value}`;
    }

    logger.success(`${name}: configuration installed.`);
}

logger.info('The environment in /etc/profile.d/js-package-managers.sh applies from the next login.');
