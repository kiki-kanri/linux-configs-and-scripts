// Usage: sudo scripts/kit/run.sh scripts/install/7zip.ts

import { constants } from 'node:fs/promises';

import { Command } from '@commander-js/extra-typings';
import {
    downloadGithubReleaseAsset,
    fetchLatestGithubRelease,
} from '@kikiutils/scripts-kit/download';
import { run } from '@kikiutils/scripts-kit/exec';
import { replaceDirectoryFromArchive } from '@kikiutils/scripts-kit/files';
import { getArch } from '@kikiutils/scripts-kit/linux/os';
import { logger } from '@kikiutils/scripts-kit/logger';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';

import * as paths from '../constants/paths';
import { markApplied } from '../libs/state';

const binaries = [
    '7zz',
    '7zzs',
];

const installDir = new Path('/opt/7zip');

new Command().description('Installs the latest 7-Zip release to /opt/7zip.').parse();

assertRoot();
const arch = getArch('node');
logger.info('Resolving the latest 7-Zip release...');
const release = await fetchLatestGithubRelease('ip7z/7zip', /^\d+\.\d+$/);
const filename = `7z${release.tag_name.replace('.', '')}-linux-${arch}.tar.xz`;
logger.info(`Downloading 7-Zip ${release.tag_name} for Linux ${arch}...`);
const archive = await downloadGithubReleaseAsset(release, filename);

await replaceDirectoryFromArchive(
    installDir,
    archive,
    filename,
    async (extractedDir) => {
        for (const binary of binaries) {
            await extractedDir.join(binary).access(constants.X_OK).catch(() => {
                throw new Error(`Archive ${filename} has no executable ${binary}.`);
            });
        }

        await run`chmod -R u=rwX,go=rX ${extractedDir.value}`;
        return extractedDir;
    },
);

for (const binary of binaries) await paths.system.localBinDir.join(binary).replaceSymlink(installDir.join(binary));
await markApplied();
logger.success(`7-Zip ${release.tag_name} installed: ${binaries.map((binary) => paths.system.localBinDir.join(binary).value).join(', ')}`);
