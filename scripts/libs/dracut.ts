import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

import { isPackageInstalled } from './dpkg';
import { run } from './exec';

/**
 * Locally built dracut images embed /etc/sysctl.d, so a changed or removed setting keeps applying at boot until the
 * images are rebuilt. Rebuilds every installed kernel's image older than `mtimeMs`.
 */
export async function rebuildDracutImagesOlderThan(mtimeMs: number) {
    if (!await isPackageInstalled('dracut')) return;

    // dracut --regenerate-all includes leftover modules directories from removed kernels.
    const { stdout: kernels } = await execa`linux-version list`;
    for (const kernel of kernels.split('\n').filter(Boolean)) {
        const image = new Path('/boot', `initrd.img-${kernel}`);
        const stat = await image.stat({ throwIfNoEntry: false });
        if (stat && stat.mtimeMs >= mtimeMs) continue;

        logger.info(`Rebuilding ${image.value}...`);
        await run`dracut --force ${image.value} ${kernel}`;
    }
}
