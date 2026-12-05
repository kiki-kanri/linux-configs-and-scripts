// Usage: sudo scripts/kit/run.sh scripts/security/kernel.ts

import { logger } from '@kikiutils/scripts-kit/logger';

import { installConf } from '../libs/conf';
import { run } from '../libs/exec';
import { assertRoot } from '../libs/system';

assertRoot();
const target = await installConf('etc/sysctl.d/99-zz-kernel-security.conf', 0o644);

// Apply only this file, with the parser systemd uses at boot.
logger.info('Applying the kernel security baseline...');
await run`/usr/lib/systemd/systemd-sysctl --strict ${target.value}`;
logger.success(`Kernel security baseline installed and applied: ${target.value}`);
