import { Path } from '@kikiutils/shared/classes/path';

import type { CleanupTask } from '../libs/cleanup';

// Earlier versions set DO_NOT_TRACK here; security/privacy.ts now sets it in /etc/profile.d/telemetry.sh.
const legacyPath = new Path('/etc/profile.d/99-node-security.sh');

export const task: CleanupTask = {
    description: 'the profile.d file that set DO_NOT_TRACK',
    isPresent: async () => await legacyPath.exists(),
    remove: async () => await legacyPath.rm({ force: true }),
};
