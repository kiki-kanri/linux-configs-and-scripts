// Usage: sudo scripts/kit/run.sh scripts/system/vim.ts
// Installs the system-wide Vim settings as /etc/vim/vimrc.local, which the distribution's /etc/vim/vimrc loads. The
// package's vimrc stays untouched so upgrades never prompt about it.

import { logger } from '@kikiutils/scripts-kit/logger';

import { task as legacyVimConfig } from '../cleanup/vim-config';
import { installConf } from '../libs/conf';
import { assertRoot } from '../libs/system';

assertRoot();
await installConf('etc/vim/vimrc.local', 0o644);
if (await legacyVimConfig.isPresent()) logger.warn('Run scripts/cleanup.ts vim-config to remove the legacy Vim configuration.');
logger.success('Installed /etc/vim/vimrc.local.');
