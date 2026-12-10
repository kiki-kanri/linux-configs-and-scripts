// Usage: sudo scripts/kit/run.sh scripts/system/motd.ts

import { Command } from '@commander-js/extra-typings';
import { run } from '@kikiutils/scripts-kit/exec';
import {
    isPackageInstalled,
    isPackageOwnedPath,
} from '@kikiutils/scripts-kit/linux/dpkg';
import { logger } from '@kikiutils/scripts-kit/logger';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

import { installConf } from '../libs/conf';
import { markApplied } from '../libs/state';

const motdDir = new Path('/etc/update-motd.d');
const keep = new Set([
    // Print only when a fsck or reboot is pending, e.g. after a kernel update.
    '98-fsck-at-reboot',
    '98-reboot-required',
]);

// Minimized Ubuntu images create this one at build time, so no package owns it.
const imageScripts = new Set(['60-unminimize']);

new Command().description('Installs the MOTD and disables the package-provided update-motd.d scripts with dpkg-statoverride, which package upgrades respect, unlike chmod. Rerun after installing packages that add new scripts.').parse();

assertRoot();
await installConf('etc/update-motd.d/97-security-updates', 0o755);
await installConf('etc/update-motd.d/9999-cat', 0o755);

if (await isPackageInstalled('landscape-common')) {
    // An upgrade recreates the login link from debconf even if the link was removed by hand.
    await execa({ input: 'landscape-common landscape-common/sysinfo select Do not display sysinfo on login\n' })`debconf-set-selections`;
    const motdLink = motdDir.join('50-landscape-sysinfo');
    const profileLink = new Path('/etc/profile.d/50-landscape-sysinfo.sh');
    if (await motdLink.lstat({ throwIfNoEntry: false }) || await profileLink.lstat({ throwIfNoEntry: false })) {
        logger.info('Turning off the Landscape sysinfo on login...');
        await run`dpkg-reconfigure --frontend=noninteractive landscape-common`;
    }
}

for (const name of (await motdDir.readdir()).sort()) {
    const script = motdDir.join(name);
    // Other scripts no package owns are the administrator's.
    if (keep.has(name) || (!imageScripts.has(name) && !await isPackageOwnedPath(script.value))) continue;
    if ((await execa({ reject: false })`dpkg-statoverride --list ${script.value}`).exitCode === 0) continue;

    logger.info(`Disabling ${script.value}...`);
    await execa`dpkg-statoverride --update --add root root 0644 ${script.value}`;
}

// Ubuntu: the statoverride hides 50-motd-news, but its timer still fetches from Canonical.
if (await new Path('/usr/lib/systemd/system/motd-news.timer').exists()) await run`systemctl --quiet disable --now motd-news.timer`;

await markApplied();
logger.success('MOTD configured.');
