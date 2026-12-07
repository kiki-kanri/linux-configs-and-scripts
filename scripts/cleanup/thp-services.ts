import { Path } from '@kikiutils/shared/classes/path';

import { anyExists } from '../libs/cleanup';
import type { CleanupTask } from '../libs/cleanup';
import { rebuildDracutImagesOlderThan } from '../libs/dracut';
import { run } from '../libs/exec';

// Units of earlier versions set transparent huge pages late in the boot, overriding tuning/memory.ts.
const unitPaths = [
    'disable-thp.service',
    'setup-thp.service',
    'thp-tuning.service',
].map((name) => new Path('/etc/systemd/system', name));

const sysctlPath = new Path('/etc/sysctl.d/99-db-tuning.conf');

export const task: CleanupTask = {
    description: 'the transparent huge page services and database sysctl file of earlier versions',
    isPresent: async () => await anyExists([
        ...unitPaths,
        sysctlPath,
    ]),
    remove: async () => {
        for (const path of unitPaths) {
            if (!await path.exists()) continue;
            // Not stopped: the values it set stay until the next boot either way.
            await run`systemctl disable ${path.basename()}`;
            await path.rm();
        }

        await run`systemctl daemon-reload`;
        if (!await sysctlPath.exists()) return;
        await sysctlPath.rm();
        await rebuildDracutImagesOlderThan(Date.now());
    },
};
