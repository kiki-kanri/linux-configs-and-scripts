// Usage: sudo scripts/kit/run.sh scripts/security/kernel.ts
// Installs the kernel hardening sysctl baseline from conf/ and applies it now; systemd-sysctl applies it at boot.

import { logger } from '@kikiutils/scripts-kit/logger';
import { execa } from 'execa';

import { installConf } from '../libs/conf';
import { assertRoot } from '../libs/system';

assertRoot();
const target = await installConf('etc/sysctl.d/99-zz-kernel-security.conf', 0o644);

// Apply only this file, with the parser systemd uses at boot.
logger.info('Applying the kernel security baseline...');
await execa(
    '/usr/lib/systemd/systemd-sysctl',
    [
        '--strict',
        target.value,
    ],
    { stdio: 'inherit' },
);

logger.success(`Kernel security baseline installed and applied: ${target.value}`);
