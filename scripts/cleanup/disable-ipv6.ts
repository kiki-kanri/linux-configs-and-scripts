import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';

import type { CleanupTask } from '../libs/cleanup';
import { isPackageInstalled } from '../libs/dpkg';
import { rebuildDracutImagesOlderThan } from '../libs/dracut';

// Earlier versions disabled IPv6 on every interface, including loopback; the file name lost and gained its prefix.
const legacyPaths = [
    new Path('/etc/sysctl.d/99-disable-ipv6.conf'),
    new Path('/etc/sysctl.d/disable-ipv6.conf'),
];

export const task: CleanupTask = {
    description: 'the sysctl files that disabled IPv6',
    isPresent: async () => {
        for (const path of legacyPaths) if (await path.exists()) return true;
        return false;
    },
    remove: async () => {
        for (const path of legacyPaths) await path.rm({ force: true });
        if (await isPackageInstalled('dracut')) await rebuildDracutImagesOlderThan(Date.now());
        // Re-enabling live would start SLAAC and add addresses and routes under running services.
        logger.info('IPv6 follows the remaining configuration from the next boot.');
    },
};
