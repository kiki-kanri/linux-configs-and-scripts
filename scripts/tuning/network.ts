// Usage: sudo scripts/kit/run.sh scripts/tuning/network.ts

import { Command } from '@commander-js/extra-typings';
import { logger } from '@kikiutils/scripts-kit/logger';

import { installConf } from '../libs/conf';
import { isPackageInstalled } from '../libs/dpkg';
import { rebuildDracutImagesOlderThan } from '../libs/dracut';
import { assertRoot } from '../libs/system';

new Command().description('Installs the network tuning, which applies at the next boot.').parse();

assertRoot();
const sysctl = await installConf('etc/sysctl.d/99-zz-network.conf', 0o644);

// dracut-core also ships the CLI when another package manages the boot images.
if (await isPackageInstalled('dracut')) {
    const dracut = await installConf('etc/dracut.conf.d/99-zz-network.conf', 0o644);
    await rebuildDracutImagesOlderThan(Math.max((await sysctl.stat()).mtimeMs, (await dracut.stat()).mtimeMs));
}

logger.success('Network tuning installed; it applies at the next boot.');
