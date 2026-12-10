// Usage: sudo scripts/kit/run.sh scripts/security/blocklist.ts

import { Command } from '@commander-js/extra-typings';
import {
    execaParsed,
    run,
} from '@kikiutils/scripts-kit/exec';
import { updateAptIndex } from '@kikiutils/scripts-kit/linux/apt';
import { listInstalledPackages } from '@kikiutils/scripts-kit/linux/dpkg';
import { logger } from '@kikiutils/scripts-kit/logger';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';

import { installConf } from '../libs/conf';
import { markApplied } from '../libs/state';

const allowListPath = new Path('/etc/nft-blocklist/allow.list');
const requiredPackages = [
    'curl',
    'jq',
    'nftables',
];

new Command().description('Installs an nftables blocklist next to UFW, Docker and Fail2Ban, updated daily: connections the host or its containers open to Spamhaus DROP and Emerging Threats compromised hosts are refused unless listed in /etc/nft-blocklist/allow.list, and SMTP to public addresses is left to Postfix. Inbound traffic and its replies are not filtered. A list that fails to update keeps its last good copy.').parse();

assertRoot();
const installed = await listInstalledPackages();
const missing = requiredPackages.filter((name) => !installed.has(name));
if (missing.length > 0) {
    logger.info(`Installing ${missing.join(', ')}...`);
    await updateAptIndex();
    await run`apt-get install -y --no-install-recommends ${missing}`;
}

logger.info('Installing the blocklist updater...');
await installConf('usr/local/sbin/update-nft-blocklist.sh', 0o755);
await installConf('etc/systemd/system/nft-blocklist.service', 0o644);
await installConf('etc/systemd/system/nft-blocklist-update.service', 0o644);
await installConf('etc/systemd/system/nft-blocklist-update.timer', 0o644);
await installConf('etc/systemd/system/nftables.service.d/zz-nft-blocklist.conf', 0o644);
if (!await allowListPath.exists()) {
    await allowListPath.parent.makeDirectory(0o755);
    await allowListPath.replaceFile(
        `# Addresses or CIDR ranges the blocklist never refuses connections to, one per line; SMTP to public addresses stays refused.
# Apply with: systemctl restart nft-blocklist.service
`,
        0o644,
    );
}

await run`systemctl daemon-reload`;
// Active from now on, so that a reload of nftables.service, which flushes the ruleset, reloads the table too.
await run`systemctl --quiet enable --now nft-blocklist.service nft-blocklist-update.timer`;
logger.info('Downloading the lists and loading the blocklist...');
// A list that fails to download is retried by the timer; the others are loaded regardless.
const { failed } = await run({ reject: false })`systemctl start nft-blocklist-update.service`;
if (failed && (await execaParsed({ reject: false })`nft list table inet blocklist`).failed) throw new Error('The blocklist was not loaded; see journalctl -u nft-blocklist-update.service, fix the cause and run this again.');
if (failed) logger.warn('The update did not fully succeed; see journalctl -u nft-blocklist-update.service.');
await markApplied();
logger.success(`Blocklist installed; it updates daily. Add exceptions to ${allowListPath.value}.`);
