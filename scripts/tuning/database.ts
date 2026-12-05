// Usage: sudo scripts/kit/run.sh scripts/tuning/database.ts
// Installs the database host memory tuning (transparent huge pages and overcommit) from conf/; it takes effect at the
// next boot. Not for MongoDB 7.0 or earlier, which needs transparent huge pages off.

import { logger } from '@kikiutils/scripts-kit/logger';

import { installConf } from '../libs/conf';
import { assertRoot } from '../libs/system';

assertRoot();
await installConf('etc/tmpfiles.d/99-zz-database.conf', 0o644);
await installConf('etc/sysctl.d/99-zz-database.conf', 0o644);
logger.success('Database tuning installed; it applies at the next boot.');
