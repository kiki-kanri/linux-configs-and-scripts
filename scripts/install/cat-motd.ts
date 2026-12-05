// Usage: sudo scripts/kit/run.sh scripts/install/cat-motd.ts
// Installs the cat banner shown at login through update-motd.d.

import { logger } from '@kikiutils/scripts-kit/logger';

import { installConf } from '../libs/conf';
import { assertRoot } from '../libs/system';

assertRoot();
const target = await installConf('etc/update-motd.d/9999-cat', 0o755);
logger.success(`Cat MOTD installed: ${target.value}`);
