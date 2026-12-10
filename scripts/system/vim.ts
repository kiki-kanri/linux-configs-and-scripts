// Usage: sudo scripts/kit/run.sh scripts/system/vim.ts

import { Command } from '@commander-js/extra-typings';
import { run } from '@kikiutils/scripts-kit/exec';
import { logger } from '@kikiutils/scripts-kit/logger';
import { assertRoot } from '@kikiutils/scripts-kit/system';

import { installConf } from '../libs/conf';
import { markApplied } from '../libs/state';

new Command().description('Installs /etc/vim/vimrc.local, which the distribution\'s /etc/vim/vimrc loads; the package\'s vimrc stays untouched so upgrades never prompt about it. Also makes Vim the system\'s default editor.').parse();

assertRoot();
await installConf('etc/vim/vimrc.local', 0o644);
// What crontab -e, visudo and git open; Debian's default is nano. An EDITOR variable would not survive sudo.
await run`update-alternatives --set editor /usr/bin/vim.basic`;
await markApplied();
logger.success('/etc/vim/vimrc.local installed; Vim is now the default editor.');
