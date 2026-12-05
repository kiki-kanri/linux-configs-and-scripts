// Usage: sudo scripts/kit/run.sh scripts/system/motd.ts
// Sets the dynamic login MOTD to the cat banner plus the notices that need action. Other package-provided update-motd.d scripts
// are made non-executable with dpkg-statoverride, which package upgrades respect, unlike chmod; scripts added by the
// admin are left alone. Rerun after installing packages that add new scripts.

import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

import { installConf } from '../libs/conf';
import {
    isPackageInstalled,
    isPackagePath,
} from '../libs/dpkg';
import { assertRoot } from '../libs/system';

const motdDir = new Path('/etc/update-motd.d');
const keep = new Set([
    '9999-cat',
    // Print only when a fsck or reboot is pending, e.g. after a kernel update.
    '98-fsck-at-reboot',
    '98-reboot-required',
]);

assertRoot();
await installConf('etc/update-motd.d/9999-cat', 0o755);

if (await isPackageInstalled('landscape-common')) {
    // An upgrade recreates the login link from debconf even if the link was removed by hand.
    await execa('debconf-set-selections', { input: 'landscape-common landscape-common/sysinfo select Do not display sysinfo on login\n' });
    const motdLink = motdDir.join('50-landscape-sysinfo');
    const profileLink = new Path('/etc/profile.d/50-landscape-sysinfo.sh');
    if (await motdLink.lstat({ throwIfNoEntry: false }) || await profileLink.lstat({ throwIfNoEntry: false })) {
        logger.info('Turning off the Landscape sysinfo on login...');
        await execa(
            'dpkg-reconfigure',
            [
                '--frontend=noninteractive',
                'landscape-common',
            ],
            { stdio: 'inherit' },
        );
    }
}

for (const name of (await motdDir.readdir()).sort()) {
    const script = motdDir.join(name);
    if (keep.has(name) || !await isPackagePath(script.value)) continue;

    const { exitCode } = await execa(
        'dpkg-statoverride',
        [
            '--list',
            script.value,
        ],
        { reject: false },
    );

    if (exitCode === 0) continue;

    logger.info(`Disabling ${script.value}...`);
    await execa(
        'dpkg-statoverride',
        [
            '--update',
            '--add',
            'root',
            'root',
            '0644',
            script.value,
        ],
    );
}

// Ubuntu: the news script is now skipped at login, but its timer would still fetch the news from Canonical.
if (await new Path('/usr/lib/systemd/system/motd-news.timer').exists()) {
    await execa(
        'systemctl',
        [
            'disable',
            '--now',
            'motd-news.timer',
        ],
        { stdio: 'inherit' },
    );
}

logger.success('MOTD configured.');
