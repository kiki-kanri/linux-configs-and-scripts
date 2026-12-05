// Usage: sudo scripts/kit/run.sh scripts/system/vim.ts
// The distribution's /etc/vim/vimrc loads vimrc.local; the package's vimrc stays untouched so upgrades never prompt
// about it.

import { logger } from '@kikiutils/scripts-kit/logger';

import { installConf } from '../libs/conf';
import { assertRoot } from '../libs/system';

assertRoot();
await installConf('etc/vim/vimrc.local', 0o644);
logger.success('Installed /etc/vim/vimrc.local.');
