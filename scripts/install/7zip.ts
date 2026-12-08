// Usage: sudo scripts/kit/run.sh scripts/install/7zip.ts

import { constants } from 'node:fs/promises';

import { Command } from '@commander-js/extra-typings';
import {
    downloadGithubReleaseAsset,
    fetchLatestGithubRelease,
} from '@kikiutils/scripts-kit/download';
import { getLinuxArch } from '@kikiutils/scripts-kit/linux/system';
import { logger } from '@kikiutils/scripts-kit/logger';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

import * as paths from '../constants/paths';

const binaries = [
    '7zz',
    '7zzs',
];

const installDir = new Path('/opt/7zip');

new Command().description('Installs the latest 7-Zip release to /opt/7zip.').parse();

assertRoot();
const arch = getLinuxArch();
logger.info('Resolving the latest 7-Zip release...');
const release = await fetchLatestGithubRelease('ip7z/7zip', /^\d+\.\d+$/);
const filename = `7z${release.tag_name.replace('.', '')}-linux-${arch}.tar.xz`;
logger.info(`Downloading 7-Zip ${release.tag_name} for Linux ${arch}...`);
const archive = await downloadGithubReleaseAsset(release, filename);

// Extracted next to the install directory so the swap is a rename on one filesystem.
const stagingDir = await Path.mkdtemp(`${installDir.value}.tmp-`);
try {
    const archivePath = stagingDir.join(filename);
    await archivePath.writeFile(archive);
    await execa`tar -xf ${archivePath.value} -C ${stagingDir.value} --no-same-owner`;
    await archivePath.rm();
    for (const binary of binaries) {
        await stagingDir.join(binary).access(constants.X_OK).catch(() => {
            throw new Error(`Archive ${filename} has no executable ${binary}.`);
        });
    }

    await execa`chmod -R u=rwX,go=rX ${stagingDir.value}`;
    await installDir.rm({
        force: true,
        recursive: true,
    });

    await stagingDir.rename(installDir);
} finally {
    await stagingDir.rm({
        force: true,
        recursive: true,
    });
}

for (const binary of binaries) await paths.system.localBin.join(binary).replaceSymlink(installDir.join(binary));
logger.success(`7-Zip ${release.tag_name} installed: ${binaries.map((binary) => paths.system.localBin.join(binary).value).join(', ')}`);
