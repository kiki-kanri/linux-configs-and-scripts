import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

import type { CleanupTask } from '../libs/cleanup';

// Units from earlier versions set transparent huge pages after boot, overriding tuning/database.ts.
const unitNames = [
    'disable-thp.service',
    'setup-thp.service',
    'thp-tuning.service',
];

const sysctlPath = new Path('/etc/sysctl.d/99-db-tuning.conf');
const replacements = [
    new Path('/etc/tmpfiles.d/99-zz-database.conf'),
    new Path('/etc/sysctl.d/99-zz-database.conf'),
];

const unitPath = (name: string) => new Path('/etc/systemd/system', name);

export const task: CleanupTask = {
    description: 'the transparent huge page services and database sysctl file replaced by tuning/database.ts',
    isPresent: async () => {
        for (const name of unitNames) if (await unitPath(name).exists()) return true;
        return await sysctlPath.exists();
    },
    remove: async ({ force }) => {
        if (!force) {
            for (const replacement of replacements) {
                if (!await replacement.exists()) {
                    throw new Error(`${replacement.value} is missing; run scripts/tuning/database.ts first, or pass --force to drop the tuning.`);
                }
            }
        }

        const systemctl = execa({ stdio: 'inherit' });
        for (const name of unitNames) {
            const path = unitPath(name);
            if (!await path.exists()) continue;

            await systemctl(
                'systemctl',
                [
                    'disable',
                    '--now',
                    name,
                ],
            );

            await path.rm();
        }

        await systemctl('systemctl', ['daemon-reload']);
        await sysctlPath.rm({ force: true });
    },
};
