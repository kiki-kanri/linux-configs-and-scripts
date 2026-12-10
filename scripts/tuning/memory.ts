// Usage: sudo scripts/kit/run.sh scripts/tuning/memory.ts

import { Command } from '@commander-js/extra-typings';
import { logger } from '@kikiutils/scripts-kit/logger';
import { assertRoot } from '@kikiutils/scripts-kit/system';

import { installConf } from '../libs/conf';
import { markApplied } from '../libs/state';

new Command().description('Installs the memory tuning for all hosts, including zswap for the swap file of scripts/system/swap.ts and memory kept for sshd under memory pressure, which applies at the next boot. Not for MongoDB 7.0 or earlier, which needs transparent huge pages off.').parse();

assertRoot();
await installConf('etc/tmpfiles.d/99-zz-memory.conf', 0o644);
await installConf('etc/sysctl.d/99-zz-memory.conf', 0o644);
await installConf('etc/systemd/system/ssh.service.d/zz-memory.conf', 0o644);
await installConf('etc/systemd/system/system.slice.d/zz-memory.conf', 0o644);
await markApplied();
logger.success('Memory tuning installed; it applies at the next boot.');
