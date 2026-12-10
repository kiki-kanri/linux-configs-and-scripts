// Usage: sudo scripts/kit/run.sh scripts/system/remove-user.ts [name] [--yes]

import { Command } from '@commander-js/extra-typings';
import { select } from '@inquirer/prompts';
import {
    run,
    runParsed,
} from '@kikiutils/scripts-kit/exec';
import { listPasswdEntries } from '@kikiutils/scripts-kit/linux/users';
import { logger } from '@kikiutils/scripts-kit/logger';
import {
    assertConfirmed,
    assertInteractive,
} from '@kikiutils/scripts-kit/prompt';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { waitUntil } from '@kikiutils/scripts-kit/wait';
import { execa } from 'execa';

import * as paths from '../constants/paths';

const program = new Command()
    .description('Removes a regular user: ends its sessions and its remaining processes, then deletes the account with its home directory, mail spool, crontab and sudoers file. Files the user owns on the other local ext, XFS, Btrfs and ZFS file systems are left in place and listed, up to 50, since a later account with the same UID would own them.')
    .argument('[name]', 'the user to remove; without it, a terminal offers the regular users to choose from')
    .option('-y, --yes', 'remove without asking')
    .parse();

const [nameArgument] = program.processedArgs;
const options = program.opts();

assertRoot();
// Local accounts only: userdel cannot remove one that a directory service provides.
const users = await listPasswdEntries({ localOnly: true });
const regularUsers = await listPasswdEntries({
    localOnly: true,
    regularOnly: true,
});

const invokerUid = Number(process.env.SUDO_UID);
let user;
if (nameArgument) {
    user = users.find(({ name }) => name === nameArgument);
    if (!user) throw new Error(`There is no local user ${nameArgument}.`);
    if (!regularUsers.some(({ name }) => name === nameArgument)) throw new Error(`${user.name} has UID ${user.uid} and is not a regular user.`);
    if (user.uid === invokerUid) throw new Error(`${user.name} is the user running this script; use another administrator account.`);
} else {
    assertInteractive('pass the name');
    const choices = regularUsers.filter(({ uid }) => uid !== invokerUid).map((user) => ({
        name: `${user.name} (UID ${user.uid}, ${user.home.value})`,
        value: user,
    }));

    if (choices.length === 0) throw new Error('There is no regular user to remove.');
    user = await select({
        choices,
        message: 'User to remove',
    });
}

const {
    home,
    name,
    uid,
} = user;

const sudoersPath = paths.system.sudoersDir.join(name);

assertInteractive('pass --yes to remove the user', options.yes);
await assertConfirmed({
    default: false,
    message: `Remove ${name} (UID ${uid}) and delete ${home.value}?`,
    yes: options.yes,
});

logger.info(`Ending the sessions of ${name}...`);
// Lingering would keep the user's service manager alive after the sessions end. logind may know neither. By UID: logind would read a name made of digits as one.
await execa({ reject: false })`loginctl disable-linger ${uid}`;
await execa({ reject: false })`loginctl terminate-user ${uid}`;
// Processes started outside a session, such as by cron, survive that, and userdel refuses a user that has any. Only this PID namespace: a privileged container shares the host's UIDs, and its processes are not this user's.
const ownNamespace = [
    '--ns',
    String(process.pid),
    '--nslist',
    'pid',
];

await execa({ reject: false })`pkill ${ownNamespace} --signal KILL --uid ${uid}`;
// They exit in the background.
await waitUntil(
    async () => (await execa({ reject: false })`pgrep ${ownNamespace} --uid ${uid}`).exitCode !== 0,
    {
        intervalMs: 500,
        timeoutMs: 10_000,
    },
);

logger.info(`Removing ${name}...`);
// userdel leaves the crontab behind, where a later account of the same name would run it.
await execa({ reject: false })`crontab -r -u ${name}`;
// Before userdel: it can delete the account and still fail, on a home directory it may not remove, and the rules would then wait for the next account of this name.
await sudoersPath.rm({ force: true });
await run`userdel --remove ${name}`;

// Real file systems only, each searched on its own, so that /proc, network mounts and the like are skipped.
const { filesystems } = JSON.parse((await runParsed`findmnt --json --list --output TARGET --types ext2,ext3,ext4,xfs,btrfs,zfs`).stdout) as { filesystems: Array<{ target: string }> };
const mountPoints = filesystems.map(({ target }) => target);
// Stopped after 51 lines: the user may own a data directory's worth of files.
const { stdout: owned } = await runParsed({ reject: false })`find ${mountPoints} -xdev -uid ${uid} -print`.pipe({ reject: false })`head --lines 51`;
logger.success(`Removed ${name}.`);
if (owned) {
    const ownedPaths = owned.split('\n');
    const more = ownedPaths.length > 50 ? `\n... and more; list them with: find ${mountPoints.join(' ')} -xdev -uid ${uid}` : '';
    logger.warn(`Paths outside ${home.value} still belong to UID ${uid}; a new account with that UID would own them. Remove them or give them to another owner:\n${ownedPaths.slice(0, 50).join('\n')}${more}`);
}
