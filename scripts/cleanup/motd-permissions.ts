import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

import type { CleanupTask } from '../libs/cleanup';

// Earlier versions disabled these with chmod, which a package upgrade undoes. system/motd.ts uses dpkg-statoverride
// and keeps some of them enabled, so whatever has no override gets its mode back.
const scriptPaths = [
    '00-header',
    '10-help-text',
    '50-landscape-sysinfo',
    '50-motd-news',
    '80-edk2-ovmf',
    '90-updates-available',
    '91-apt-dracles',
    '95-hwe-eol',
    '98-reboot-required',
].map((name) => new Path('/etc/update-motd.d', name));

async function listDisabledScripts() {
    const disabled: Path[] = [];
    for (const path of scriptPaths) {
        const stat = await path.stat({ throwIfNoEntry: false });
        if (!stat || (stat.mode & 0o111) !== 0) continue;
        // Exits with 1 when the path has no override; anything else is an error and must not count as one.
        if ((await execa({ reject: false })`dpkg-statoverride --list ${path.value}`).exitCode === 1) disabled.push(path);
    }

    return disabled;
}

export const task: CleanupTask = {
    description: 'the chmod earlier versions used to disable update-motd.d scripts',
    isPresent: async () => (await listDisabledScripts()).length > 0,
    remove: async () => {
        for (const path of await listDisabledScripts()) await path.chmod(0o755);
    },
};
