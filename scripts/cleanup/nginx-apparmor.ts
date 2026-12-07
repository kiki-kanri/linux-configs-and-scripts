import { Path } from '@kikiutils/shared/classes/path';

import type { CleanupTask } from '../libs/cleanup';
import { run } from '../libs/exec';

// Earlier versions confined nginx with this profile; it attaches to /usr/sbin/nginx and would keep confining the new
// build, whose files it does not describe. Unloading leaves the running nginx unconfined.
const profilePath = new Path('/etc/apparmor.d/usr.sbin.nginx');
// Created empty for the administrator's additions; kept when it has some.
const localPath = new Path('/etc/apparmor.d/local/usr.sbin.nginx');
const disabledPath = new Path('/etc/apparmor.d/disable/usr.sbin.nginx');
const loadedProfilesPath = new Path('/sys/kernel/security/apparmor/profiles');

async function isLoaded() {
    if (!await loadedProfilesPath.exists()) return false;
    // One "<name> (<mode>)" line per profile.
    return (await loadedProfilesPath.readFile('utf8')).split('\n').some((line) => line.startsWith('nginx ('));
}

export const task: CleanupTask = {
    description: 'the nginx AppArmor profile',
    isPresent: async () => await profilePath.exists(),
    remove: async () => {
        if (await isLoaded()) await run`apparmor_parser --remove ${profilePath.value}`;
        await profilePath.rm({ force: true });
        if (await localPath.exists() && (await localPath.readFile()).length === 0) await localPath.rm();
        await disabledPath.rm({ force: true });
    },
};
