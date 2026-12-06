import { Path } from '@kikiutils/shared/classes/path';

import type { CleanupTask } from '../libs/cleanup';
import { isPackageInstalled } from '../libs/dpkg';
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
    isPresent: async () => {
        for (const path of unitPaths) if (await path.exists()) return true;
        return await sysctlPath.exists();
    },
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
        if (await isPackageInstalled('dracut')) await rebuildDracutImagesOlderThan(Date.now());
    },
};
