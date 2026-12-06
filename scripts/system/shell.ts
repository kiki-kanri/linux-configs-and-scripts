// Usage: sudo scripts/kit/run.sh scripts/system/shell.ts [--yes]

import { Command } from '@commander-js/extra-typings';
import { confirm } from '@inquirer/prompts';
import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

import { installConf } from '../libs/conf';
import { replaceFile } from '../libs/fs';
import { assertRoot } from '../libs/system';
import { listLoginUsers } from '../libs/users';

const confFiles = [
    'etc/bashrc.d/aliases.sh',
    'etc/bashrc.d/completion.sh',
    'etc/bashrc.d/gcc-colors.sh',
    'etc/bashrc.d/history.sh',
    'etc/bashrc.d/tabs.sh',
    'etc/profile.d/cuda.sh',
    'etc/profile.d/paths.sh',
    'etc/profile.d/umask.sh',
];

// Nothing reads /etc/bashrc.d by itself. The loader sits at the end of each ~/.bashrc rather than in /etc/bash.bashrc,
// which bash reads first: the distributions' ~/.bashrc define ls and ll after that and would win over aliases.sh.
const loaderMarker = '/etc/bashrc.d/';
const loader = `
# Added by linux-configs-and-scripts: settings for every user, then this user's own.
case $- in
*i*)
    for _file in /etc/bashrc.d/*.sh ~/.bashrc.d/*.sh; do
        [ -r "$_file" ] && . "$_file"
    done
    unset _file
    ;;
esac
`;

const skelBashrcPath = new Path('/etc/skel/.bashrc');
const options = new Command()
    .description('Installs the shell settings into /etc/profile.d and /etc/bashrc.d, and adds the loader for /etc/bashrc.d and ~/.bashrc.d to /etc/skel/.bashrc and to the ~/.bashrc of root and every regular user. The files the distribution ships stay otherwise untouched.')
    .option('-y, --yes', 'add the loader for every user without asking')
    .parse()
    .opts();

async function hasLoader(path: Path) {
    return await path.exists() && (await path.readFile('utf8')).includes(loaderMarker);
}

assertRoot();
if (!options.yes && !process.stdin.isTTY) throw new Error('No terminal to ask on; pass --yes to add the loader for every user.');
for (const file of confFiles) await installConf(file, 0o644);
if (!await hasLoader(skelBashrcPath)) await replaceFile(skelBashrcPath, `${await skelBashrcPath.readFile('utf8')}${loader}`);
for (const { home, name } of await listLoginUsers()) {
    const bashrcPath = home.join('.bashrc');
    if (await hasLoader(bashrcPath)) {
        logger.info(`${name}: the loader is already in ${bashrcPath.value}.`);
        continue;
    }

    if (!options.yes && !await confirm({ message: `Add the /etc/bashrc.d loader to ${bashrcPath.value}?` })) {
        logger.info(`${name}: skipped.`);
        continue;
    }

    // As the user: a new file gets its ownership, and nothing in its home directory can redirect a write made as root.
    await execa({
        input: loader,
        stdio: [
            'pipe',
            'inherit',
            'inherit',
        ],
    })`runuser -u ${name} -- sh -c ${'cat >>"$1"'} sh ${bashrcPath.value}`;

    logger.success(`${name}: loader added to ${bashrcPath.value}.`);
}

logger.info('/etc/profile.d applies from the next login, /etc/bashrc.d from the next shell.');
