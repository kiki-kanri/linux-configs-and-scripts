// Usage: sudo scripts/kit/run.sh scripts/security/permissions.ts

import { Command } from '@commander-js/extra-typings';
import { runParsed } from '@kikiutils/scripts-kit/exec';
import { updateTextFile } from '@kikiutils/scripts-kit/files';
import {
    purgePackages,
    selectPurgeable,
} from '@kikiutils/scripts-kit/linux/apt';
import {
    getGroupEntry,
    listLoginUsers,
} from '@kikiutils/scripts-kit/linux/users';
import { logger } from '@kikiutils/scripts-kit/logger';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';

import { installConf } from '../libs/conf';
import { releaseCrashKernelMemory } from '../libs/kdump';
import { markApplied } from '../libs/state';

const adduserConfPath = new Path('/etc/adduser.conf');
const loginDefsPath = new Path('/etc/login.defs');
const suPamPath = new Path('/etc/pam.d/su');
const suRestriction = 'auth       required   pam_wheel.so use_uid group=sudo';

new Command().description('Tightens permissions: new home directories get no access for other users, su is limited to the sudo group, and core dumps are off for sessions, services (from the next boot) and the kernel, whose kdump-tools is removed. Lists existing home directories other users can enter and world-writable directories without the sticky bit, without changing them.').parse();

function hasOtherAccess(mode: string) {
    return (Number.parseInt(mode, 8) & 0o007) !== 0;
}

/** useradd reads every line, so the last one for a setting wins. */
function lastLoginDefsValue(loginDefs: string, name: string) {
    return [...loginDefs.matchAll(new RegExp(String.raw`^[\t ]*${name}[\t ]+"?(\d+)"?[\t ]*$`, 'gm'))].at(-1);
}

function withoutOtherAccess(mode: string) {
    return `0${(Number.parseInt(mode, 8) & 0o770).toString(8).padStart(3, '0')}`;
}

assertRoot();
logger.info('Setting the mode of new home directories...');
// useradd reads HOME_MODE, and falls back to its UMASK, 022 when that is missing too.
await updateTextFile(
    loginDefsPath,
    (loginDefs) => {
        const homeModeLine = lastLoginDefsValue(loginDefs, 'HOME_MODE');
        if (homeModeLine) {
            if (!hasOtherAccess(homeModeLine[1]!)) return loginDefs;
            return `${loginDefs.slice(0, homeModeLine.index)}HOME_MODE\t${withoutOtherAccess(homeModeLine[1]!)}${loginDefs.slice(homeModeLine.index + homeModeLine[0].length)}`;
        }

        const umask = Number.parseInt(lastLoginDefsValue(loginDefs, 'UMASK')?.[1] ?? '022', 8);
        const umaskMode = (0o777 & ~umask).toString(8);
        return hasOtherAccess(umaskMode) ? `${loginDefs.replace(/\n?$/, '\n')}HOME_MODE\t${withoutOtherAccess(umaskMode)}\n` : loginDefs;
    },
);

// adduser's own defaults, used while the line is commented out, give other users no access.
await updateTextFile(adduserConfPath, (adduserConf) => adduserConf.replaceAll(/^[\t ]*DIR_MODE[\t ]*=[\t ]*(["']?)(\d+)\1[\t ]*$/gm, (line, _quote: string, mode: string) => hasOtherAccess(mode) ? `DIR_MODE=${withoutOtherAccess(mode)}` : line));

const suPam = await suPamPath.readFile('utf8');
// A deny line, as in the stock example, limits other groups instead.
const suRestricted = /^[\t ]*auth[\t ]+required[\t ]+pam_wheel\.so(?!.*\sdeny\b)/m.test(suPam);
const hasSudoMembers = !!(await getGroupEntry('sudo'))?.members.length;
// A host administered only through su, as Debian sets it up when the installer is given a root password, would lose root.
if (!suRestricted && !hasSudoMembers) logger.warn('The sudo group has no members, so su is left open; add an administrator to it and run this again.');
if (!suRestricted && hasSudoMembers) {
    logger.info('Limiting su to the sudo group...');
    // After pam_rootok, so root still switches without a password.
    if (!await updateTextFile(suPamPath, (text) => text.replace(/^auth\s+sufficient\s+pam_rootok\.so.*$/m, (line) => `${line}\n${suRestriction}`))) {
        throw new Error(`${suPamPath.value} has no pam_rootok line to place the restriction after; add "${suRestriction}" by hand.`);
    }
}

logger.info('Turning off core dumps...');
await installConf('etc/security/limits.d/zz-linux-configs-core.conf', 0o644);
await installConf('etc/systemd/system.conf.d/zz-linux-configs-core.conf', 0o644);
await installConf('etc/systemd/coredump.conf.d/zz-linux-configs.conf', 0o644);
// The kernel's own, which also reserves up to 4G of memory at every boot.
const kernelDumpPackages = await selectPurgeable(['kdump-tools']);
if (kernelDumpPackages.length > 0) {
    logger.info(`Removing ${kernelDumpPackages.join(', ')}...`);
    await purgePackages(kernelDumpPackages);
    await releaseCrashKernelMemory();
}

// Changed by hand only: a web server may serve files from a home directory through the other permissions.
for (const { home, name } of await listLoginUsers()) {
    if (((await home.stat()).mode & 0o007) !== 0) logger.warn(`${home.value} (${name}) is open to other users; if nothing outside the user serves from it, run: chmod o-rwx ${home.value}`);
}

// Container storage is skipped: its directories belong to the containers, and host users cannot reach them through the root-only parent.
const { stdout: unstickyDirs } = await runParsed({ reject: false })`find / -xdev ( -path /var/lib/containers -o -path /var/lib/docker ) -prune -o -type d -perm -0002 ! -perm -1000 -print`;
if (unstickyDirs.trim()) logger.warn(`World-writable directories on the root file system without the sticky bit, where any user who can reach them can delete others' files:\n${unstickyDirs.trim()}`);
await markApplied();
logger.success(`Permissions tightened: new home directories closed to other users, ${suRestricted || hasSudoMembers ? 'su limited to the sudo group, ' : ''}core dumps off.`);
