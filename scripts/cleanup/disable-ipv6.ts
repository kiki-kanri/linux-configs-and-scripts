import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';

import type { CleanupTask } from '../libs/cleanup';

const sysctlPath = new Path('/etc/sysctl.d/99-disable-ipv6.conf');

export const task: CleanupTask = {
    description: 'the sysctl file that disabled IPv6 on every interface, including loopback',
    isPresent: async () => await sysctlPath.exists(),
    remove: async () => {
        await sysctlPath.rm();
        // Re-enabling live would start SLAAC and add addresses and routes under running services.
        logger.info('If the initramfs contains this sysctl file, rebuild it before rebooting. IPv6 will follow the remaining boot configuration.');
    },
};
