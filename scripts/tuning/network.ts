// Usage: sudo scripts/kit/run.sh scripts/tuning/network.ts

import { Command } from '@commander-js/extra-typings';
import { isPackageInstalled } from '@kikiutils/scripts-kit/linux/dpkg';
import { logger } from '@kikiutils/scripts-kit/logger';
import { assertRoot } from '@kikiutils/scripts-kit/system';

import { installConf } from '../libs/conf';
import { rebuildDracutImagesOlderThan } from '../libs/dracut';
import { markApplied } from '../libs/state';

new Command().description('Installs the network tuning, which applies at the next boot.').parse();

assertRoot();
const sysctlPath = await installConf('etc/sysctl.d/99-zz-network.conf', 0o644);

// dracut-core also ships the CLI when another package manages the boot images.
if (await isPackageInstalled('dracut')) {
    const dracut = await installConf('etc/dracut.conf.d/99-zz-network.conf', 0o644);
    await rebuildDracutImagesOlderThan(Math.max((await sysctlPath.stat()).mtimeMs, (await dracut.stat()).mtimeMs));
}

await markApplied();
logger.success('Network tuning installed; it applies at the next boot.');
