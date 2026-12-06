// Usage: sudo scripts/kit/run.sh scripts/system/vim.ts

import { Command } from '@commander-js/extra-typings';
import { logger } from '@kikiutils/scripts-kit/logger';

import { installConf } from '../libs/conf';
import { assertRoot } from '../libs/system';

new Command().description('Installs /etc/vim/vimrc.local, which the distribution\'s /etc/vim/vimrc loads; the package\'s vimrc stays untouched so upgrades never prompt about it.').parse();

assertRoot();
await installConf('etc/vim/vimrc.local', 0o644);
logger.success('Installed /etc/vim/vimrc.local.');
