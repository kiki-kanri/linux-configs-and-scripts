// Usage: sudo scripts/kit/run.sh scripts/install/chrome.ts

import { Command } from '@commander-js/extra-typings';
import { runParsed } from '@kikiutils/scripts-kit/exec';
import {
    configureAptRepository,
    installPackages,
    removeAptRepository,
    updateAptIndex,
} from '@kikiutils/scripts-kit/linux/apt';
import { logger } from '@kikiutils/scripts-kit/logger';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';

import { installConf } from '../libs/conf';
import { markApplied } from '../libs/state';

const setupRepository = 'google-chrome-setup';

new Command().description('Installs Google Chrome from Google\'s APT repository, or updates it; apt upgrade updates it as well. For signing in to the browser with a Google account, which Chromium cannot do. Turns off, through a policy file, usage reports, sending visited addresses, search suggestions, online spell checking, AI features, promotions, price tracking, the default browser prompt and running on after the last window is closed; Chrome then says that it is managed by an organization.').parse();

assertRoot();
// Before the package, so that the first start follows it. Chrome merges every file in the directory, so the administrator's own go next to it.
await installConf('etc/opt/chrome/policies/managed/linux-configs-and-scripts.json', 0o644);

// The package brings a source and keys of its own and renews them with its updates, so this one is only to get it. Both at once, as an interrupted run leaves them, name different keys for one repository, and apt then refuses to do anything.
if (await new Path('/etc/apt/sources.list.d/google-chrome.sources').lstat({ throwIfNoEntry: false })) await removeAptRepository(setupRepository);
else {
    logger.info('Configuring the Google Chrome repository...');
    await configureAptRepository({
        components: 'main',
        // Google adds a signing key to the file about every year, which changes this.
        keyChecksum: '54dea5f6c2a26091578cf52a999cebc6b64df478d37ad4dce96376b711e3b27c',
        keyUrl: 'https://dl.google.com/linux/linux_signing_key.pub',
        name: setupRepository,
        suite: 'stable',
        uri: 'https://dl.google.com/linux/chrome-stable/deb',
    });
}

logger.info('Installing Google Chrome...');
try {
    await updateAptIndex();
    await installPackages(['google-chrome-stable']);
} finally {
    await removeAptRepository(setupRepository);
}

const { stdout: version } = await runParsed`dpkg-query --show --showformat ${`\${Version}`} google-chrome-stable`;
await markApplied();
logger.success(`Google Chrome installed: ${version}.`);
