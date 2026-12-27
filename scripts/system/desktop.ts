// Usage: sudo scripts/kit/run.sh scripts/system/desktop.ts

import { Command } from '@commander-js/extra-typings';
import {
    run,
    runParsed,
} from '@kikiutils/scripts-kit/exec';
import {
    listInstalledPackages,
    purgePackages,
    selectPurgeable,
} from '@kikiutils/scripts-kit/linux/apt';
import { logger } from '@kikiutils/scripts-kit/logger';
import { assertRoot } from '@kikiutils/scripts-kit/system';

import { isDesktop } from '../libs/desktop';
import { markApplied } from '../libs/state';

// With their plugins, language packs and data, which are packages of their own.
const removedApps = /^(?:libreoffice|remmina|rhythmbox|shotwell|thunderbird)(?:-|$)/;
const removedPackages = new Set([
    'cups-browsed',
    'hplip',
    // LibreOffice's Python bridge; left out, it would hold back the packages it depends on.
    'python3-uno',
    'transmission-gtk',
]);

new Command().description('On a desktop, removes cups-browsed, HPLIP, LibreOffice, Remmina, Rhythmbox, Shotwell, Thunderbird and Transmission, with every package nothing needs any more; CUPS itself stays, and still finds network printers. Files in the home directories are kept, except that Thunderbird\'s, which live in its snap, go into a snapshot that snapd deletes after 31 days by default. Does nothing on a host without a display manager.').parse();

assertRoot();
if (await isDesktop()) {
    // Before the package of that name, which only installs the snap. Without --purge, snapd saves the mail in it as a snapshot first.
    if (!(await runParsed({ reject: false })`snap list thunderbird`).failed) {
        logger.info('Removing the thunderbird snap...');
        await run`snap remove thunderbird`;
    }

    const installed = await listInstalledPackages();
    const packages = await selectPurgeable([...installed].filter((name) => removedPackages.has(name) || removedApps.test(name)));
    if (packages.length > 0) {
        logger.info(`Removing ${packages.join(', ')} and unused dependencies...`);
        await purgePackages(packages, { autoremove: true });
    }

    logger.success('Desktop packages pruned.');
} else {
    logger.info('No display manager is installed; nothing to do.');
}

await markApplied();
