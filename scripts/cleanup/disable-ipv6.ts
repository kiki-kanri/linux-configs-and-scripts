import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';

import { anyExists } from '../libs/cleanup';
import type { CleanupTask } from '../libs/cleanup';
import { rebuildDracutImagesOlderThan } from '../libs/dracut';

// Earlier versions disabled IPv6 on every interface, including loopback; the file name lost and gained its prefix.
const legacyPaths = [
    new Path('/etc/sysctl.d/99-disable-ipv6.conf'),
    new Path('/etc/sysctl.d/disable-ipv6.conf'),
];

export const task: CleanupTask = {
    description: 'the sysctl files that disabled IPv6',
    isPresent: async () => await anyExists(legacyPaths),
    remove: async () => {
        for (const path of legacyPaths) await path.rm({ force: true });
        await rebuildDracutImagesOlderThan(Date.now());
        // Re-enabling live would start SLAAC and add addresses and routes under running services.
        logger.info('IPv6 follows the remaining configuration from the next boot.');
    },
};
