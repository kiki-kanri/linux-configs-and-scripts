import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

import { anyExists } from '../libs/cleanup';
import type { CleanupTask } from '../libs/cleanup';
import { run } from '../libs/exec';

// What the earlier nginx installer left that install/nginx.ts no longer uses. Removable only after install/nginx.ts has
// run: until then the updater unit runs the old updater and the old jail file holds the nginx jails.
const libDir = new Path('/usr/lib/nginx');
const modulesDir = libDir.join('modules');
const legacyPaths = [
    libDir.join('build-info'),
    new Path('/usr/local/sbin/update-cloudflare-nginx'),
    // Also held the postfix, dovecot and vsftpd jails, which the current scripts do not install.
    new Path('/etc/fail2ban/jail.d/10-linux-configs-services.local'),
];

// Installed for the GeoIP2 modules, which cleanup/nginx-conf.ts removes. Marked automatic rather than purged: something else may still depend on it.
const maxmindPackage = 'libmaxminddb0';
const updaterUnitPath = new Path('/etc/systemd/system/cloudflare-nginx-update.service');

async function isMaxmindManual() {
    const { stdout } = await execa({ reject: false })`apt-mark showmanual ${maxmindPackage}`;
    return stdout.trim() === maxmindPackage;
}

// Configuration backups, /etc/nginx.bak and its rotations /etc/nginx.bak.<YYYYmmddHHMMSS>.
async function listBackupDirs() {
    return (await new Path('/etc').readdir()).filter((name) => /^nginx\.bak(?:\.\d{14})?$/.test(name)).map((name) => new Path('/etc', name));
}

async function rmdirIfEmpty(dir: Path) {
    if (await dir.exists() && (await dir.readdir()).length === 0) await dir.rmdir();
}

export const task: CleanupTask = {
    description: 'the leftovers of the earlier nginx installer: build info, configuration backups, the old Cloudflare updater and the old Fail2Ban jail file',
    isPresent: async () => await anyExists(legacyPaths) || (await listBackupDirs()).length > 0 || (await libDir.exists() && await isMaxmindManual()),
    remove: async ({ force }) => {
        // install/nginx.ts installs this unit only after nginx restarted with the new binary and configuration.
        if (!force && !(await updaterUnitPath.exists() && (await updaterUnitPath.readFile('utf8')).includes('update-cloudflare-nginx.sh'))) {
            throw new Error('nginx still runs the earlier installation; run scripts/install/nginx.ts first.');
        }

        for (const path of legacyPaths) await path.rm({ force: true });
        await rmdirIfEmpty(modulesDir);
        await rmdirIfEmpty(libDir);
        for (const dir of await listBackupDirs()) {
            await dir.rm({
                force: true,
                recursive: true,
            });
        }

        if (await isMaxmindManual()) await run`apt-mark auto ${maxmindPackage}`;
        await run`systemctl try-reload-or-restart fail2ban.service`;
    },
};
