// Usage: sudo scripts/kit/run.sh scripts/install/vscode.ts

import { Command } from '@commander-js/extra-typings';
import {
    run,
    runParsed,
} from '@kikiutils/scripts-kit/exec';
import {
    configureAptRepository,
    installPackages,
    setDebconfSelections,
    updateAptIndex,
} from '@kikiutils/scripts-kit/linux/apt';
import { logger } from '@kikiutils/scripts-kit/logger';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';

import { markApplied } from '../libs/state';

new Command().description('Installs Visual Studio Code from Microsoft\'s APT repository, or updates it; apt upgrade updates it as well. The copilot command the package adds by default is left out.').parse();

assertRoot();
logger.info('Configuring the Visual Studio Code repository...');
// The package refreshes a source of its own on every upgrade unless one for this repository exists.
await configureAptRepository({
    components: 'main',
    keyChecksum: '2fa9c05d591a1582a9aba276272478c262e95ad00acf60eaee1644d93941e3c6',
    keyUrl: 'https://packages.microsoft.com/keys/microsoft.asc',
    name: 'vscode',
    suite: 'stable',
    uri: 'https://packages.microsoft.com/repos/code',
});

logger.info('Installing Visual Studio Code...');
await updateAptIndex();
// Kept by debconf, so an upgrade does not add the command either.
await setDebconfSelections('code code/add-copilot-command boolean false\n');
await installPackages(['code']);
// Left by an installation from before the selection.
if (await new Path('/usr/bin/copilot').lstat({ throwIfNoEntry: false })) await run`dpkg-reconfigure --frontend=noninteractive code`;
const { stdout: version } = await runParsed`dpkg-query --show --showformat ${`\${Version}`} code`;
await markApplied();
logger.success(`Visual Studio Code installed: ${version}.`);
