// Usage: sudo scripts/kit/run.sh scripts/install/nginx/conf.ts

import { Command } from '@commander-js/extra-typings';
import { run } from '@kikiutils/scripts-kit/exec';
import { isUnitActive } from '@kikiutils/scripts-kit/linux/systemd';
import { logger } from '@kikiutils/scripts-kit/logger';
import { assertRoot } from '@kikiutils/scripts-kit/system';

import * as paths from '../../constants/paths';
import { syncNginxConf } from '../../libs/nginx/conf';

new Command().description('Updates only the repository\'s files in /etc/nginx and reloads nginx, without rebuilding or restarting it. They are installed as scripts/install/nginx/index.ts does: the per-host tunables of nginx.conf are kept, the previous file stays as nginx.conf.old, and domains/, public/ssls and certs/ are never touched. A configuration the installed nginx rejects is rolled back.').parse();

assertRoot();
if (!await paths.nginx.binPath.exists()) throw new Error('nginx is not installed; run scripts/install/nginx/index.ts first.');

logger.info('Updating the nginx configuration...');
await syncNginxConf(paths.nginx.binPath);

if (await isUnitActive('nginx.service')) {
    await run`systemctl reload nginx.service`;
    logger.success('nginx configuration updated and reloaded.');
} else {
    logger.success('nginx configuration updated; nginx is not running, so nothing was reloaded.');
}
