// Usage: sudo scripts/kit/run.sh scripts/system/motd.ts

import { Command } from '@commander-js/extra-typings';
import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

import { installConf } from '../libs/conf';
import {
    isPackageInstalled,
    isPackageOwnedPath,
} from '../libs/dpkg';
import { run } from '../libs/exec';
import { assertRoot } from '../libs/system';

const motdDir = new Path('/etc/update-motd.d');
const keep = new Set([
    '9999-cat',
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

// Ubuntu: the news script is now skipped at login, but its timer would still fetch the news from Canonical.
if (await new Path('/usr/lib/systemd/system/motd-news.timer').exists()) await run`systemctl disable --now motd-news.timer`;

logger.success('MOTD configured.');
