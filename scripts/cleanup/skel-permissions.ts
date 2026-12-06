import { Path } from '@kikiutils/shared/classes/path';

import type { CleanupTask } from '../libs/cleanup';

// Earlier versions closed /etc/skel to everyone but root. The scripts that copy from it into a home directory do so as
// that user, who then cannot read it.
const modes = new Map([
    [
        '/etc/skel',
        0o755,
    ],
    [
        '/etc/skel/.bashrc',
        0o644,
    ],
    [
        '/etc/skel/.config',
        0o755,
    ],
    [
        '/etc/skel/.config/pnpm',
        0o755,
    ],
    [
        '/etc/skel/.profile',
        0o644,
    ],
]);

async function listClosedPaths() {
    const closed: Array<[Path, number]> = [];
    for (const [value, mode] of modes) {
        const path = new Path(value);
        const stat = await path.stat({ throwIfNoEntry: false });
        if (stat && (stat.mode & 0o7777) !== mode) {
            closed.push([
                path,
                mode,
            ]);
        }
    }

    return closed;
}

export const task: CleanupTask = {
    description: 'the root-only permissions on /etc/skel',
    isPresent: async () => (await listClosedPaths()).length > 0,
    remove: async () => {
        for (const [path, mode] of await listClosedPaths()) await path.chmod(mode);
    },
};
