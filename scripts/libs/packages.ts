import { run } from '@kikiutils/scripts-kit/exec';
import {
    purgePackages,
    selectPurgeable,
} from '@kikiutils/scripts-kit/linux/apt';
import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';

/** Purges those of `names` that nothing outside them needs; returns them. */
export async function removePackages(names: readonly string[], { autoremove = false } = {}) {
    const packages = await selectPurgeable(names);
    if (packages.length > 0) {
        logger.info(`Removing ${packages.join(', ')}${autoremove ? ' and unused dependencies' : ''}...`);
        await purgePackages(packages, { autoremove });
    }

    return packages;
}

/** Removes the installed ones of `names`; snapd first saves the data in them as a snapshot, which it deletes after 31 days by default. */
export async function removeSnaps(names: readonly string[]) {
    for (const name of names) {
        // Checked on disk: once security/privacy.ts has masked snapd, snap list hangs for two minutes.
        if (!await new Path('/snap', name).exists()) continue;
        logger.info(`Removing the ${name} snap...`);
        await run`snap remove ${name}`;
    }
}
