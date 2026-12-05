// Usage: sudo scripts/kit/run.sh scripts/tuning/network.ts
// Installs the network tuning sysctl file from conf/; it takes effect at the next boot. On dracut hosts it is also
// added to each installed kernel's initramfs.

import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

import { installConf } from '../libs/conf';
import { assertRoot } from '../libs/system';

assertRoot();
const sysctl = await installConf('etc/sysctl.d/99-zz-network.conf', 0o644);

// dracut-core also ships the CLI when another package manages the boot images.
const { stdout: dracutPackage } = await execa(
    'dpkg-query',
    [
        '--status',
        'dracut',
    ],
    { reject: false },
);

if (/^Status: \S+ ok installed$/m.test(dracutPackage)) {
    const dracut = await installConf('etc/dracut.conf.d/99-zz-network.conf', 0o644);
    const configMtime = Math.max((await sysctl.stat()).mtimeMs, (await dracut.stat()).mtimeMs);
    // dracut --regenerate-all includes leftover modules directories from removed kernels.
    const { stdout: kernels } = await execa('linux-version', ['list']);
    for (const kernel of kernels.split('\n').filter(Boolean)) {
        const image = new Path('/boot', `initrd.img-${kernel}`);
        const stat = await image.stat({ throwIfNoEntry: false });
        if (stat && stat.mtimeMs >= configMtime) continue;

        logger.info(`Rebuilding ${image.value} with the network tuning...`);
        await execa(
            'dracut',
            [
                '--force',
                image.value,
                kernel,
            ],
            { stdio: 'inherit' },
        );
    }
}

logger.success('Network tuning installed; it applies at the next boot.');
