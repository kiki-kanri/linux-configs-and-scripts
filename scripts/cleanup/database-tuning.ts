import { Path } from '@kikiutils/shared/classes/path';

import { anyExists } from '../libs/cleanup';
import type { CleanupTask } from '../libs/cleanup';
import { rebuildDracutImagesOlderThan } from '../libs/dracut';

// tuning/database.ts was renamed to tuning/memory.ts, which installs the same settings under new names.
const legacyPaths = [
    new Path('/etc/sysctl.d/99-zz-database.conf'),
    new Path('/etc/tmpfiles.d/99-zz-database.conf'),
];

export const task: CleanupTask = {
    description: 'the database tuning files replaced by tuning/memory.ts',
    isPresent: async () => await anyExists(legacyPaths),
    remove: async () => {
        for (const path of legacyPaths) await path.rm({ force: true });
        await rebuildDracutImagesOlderThan(Date.now());
    },
};
