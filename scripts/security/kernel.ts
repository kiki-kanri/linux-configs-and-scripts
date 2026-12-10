// Usage: sudo scripts/kit/run.sh scripts/security/kernel.ts

import { Command } from '@commander-js/extra-typings';
import { run } from '@kikiutils/scripts-kit/exec';
import { logger } from '@kikiutils/scripts-kit/logger';
import { assertRoot } from '@kikiutils/scripts-kit/system';

import * as paths from '../constants/paths';
import { installConf } from '../libs/conf';
import { markApplied } from '../libs/state';

new Command().description('Installs and applies the kernel security baseline.').parse();

assertRoot();
const sysctlPath = await installConf('etc/sysctl.d/99-zz-kernel-security.conf', 0o644);

// Apply only this file, with the parser systemd uses at boot.
logger.info('Applying the kernel security baseline...');
await run`${paths.system.systemdSysctl.value} --strict ${sysctlPath.value}`;
await markApplied();
logger.success(`Kernel security baseline installed and applied from ${sysctlPath.value}.`);
