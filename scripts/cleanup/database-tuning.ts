import { Path } from '@kikiutils/shared/classes/path';

import type { CleanupTask } from '../libs/cleanup';
import { isPackageInstalled } from '../libs/dpkg';
import { rebuildDracutImagesOlderThan } from '../libs/dracut';

// tuning/database.ts was renamed to tuning/memory.ts, which installs the same settings under new names.
const legacyPaths = [
    new Path('/etc/sysctl.d/99-zz-database.conf'),
    new Path('/etc/tmpfiles.d/99-zz-database.conf'),
];

export const task: CleanupTask = {
    description: 'the database tuning files replaced by tuning/memory.ts',
    isPresent: async () => {
        for (const path of legacyPaths) if (await path.exists()) return true;
        return false;
    },
    remove: async () => {
        for (const path of legacyPaths) await path.rm({ force: true });
        if (await isPackageInstalled('dracut')) await rebuildDracutImagesOlderThan(Date.now());
    },
};
