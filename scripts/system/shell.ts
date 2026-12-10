// Usage: sudo scripts/kit/run.sh scripts/system/shell.ts [--yes]

import { Command } from '@commander-js/extra-typings';
import { updateTextFile } from '@kikiutils/scripts-kit/files';
import {
    listLoginUsers,
    writeFileAsUser,
} from '@kikiutils/scripts-kit/linux/users';
import { logger } from '@kikiutils/scripts-kit/logger';
import {
    assertInteractive,
    confirm,
} from '@kikiutils/scripts-kit/prompt';
import {
    assertRoot,
    requireCommand,
} from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';

import { installConf } from '../libs/conf';
import { setMarkedBlock } from '../libs/marked-block';
import { markApplied } from '../libs/state';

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

// Nothing reads /etc/bashrc.d by itself. The loader sits at the end of each ~/.bashrc rather than in /etc/bash.bashrc, which bash reads first: the distributions' ~/.bashrc define ls and ll after that and would win over aliases.sh.
const loaderName = 'bashrc.d loader';
const loader = `
# Settings for every user, then this user's own.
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
    .option('-y, --yes', 'write the loader for every user without asking')
    .parse()
    .opts();

assertRoot();
// aliases.sh points ls, l and ll at it.
requireCommand('lsd', 'run scripts/install/base-packages.ts first');
assertInteractive('pass --yes to write the loader for every user', options.yes);
for (const file of confFiles) await installConf(file, 0o644);
await updateTextFile(skelBashrcPath, (skelBashrc) => setMarkedBlock(skelBashrc, loaderName, loader));
for (const { home, name } of await listLoginUsers()) {
    const bashrcPath = home.join('.bashrc');
    const bashrc = await bashrcPath.readFileIfExists('utf8') ?? '';
    const nextBashrc = setMarkedBlock(bashrc, loaderName, loader);
    if (nextBashrc === bashrc) {
        logger.info(`${name}: the loader in ${bashrcPath.value} is up to date.`);
        continue;
    }

    if (
        !await confirm({
            message: `Write the /etc/bashrc.d loader to ${bashrcPath.value}?`,
            yes: options.yes,
        })
    ) {
        logger.info(`${name}: skipped.`);
        continue;
    }

    await writeFileAsUser(name, bashrcPath, nextBashrc);
    logger.success(`${name}: loader written to ${bashrcPath.value}.`);
}

await markApplied();
logger.success('Shell settings installed: /etc/profile.d applies from the next login, /etc/bashrc.d from the next shell.');
