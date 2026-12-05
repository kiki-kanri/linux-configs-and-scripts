// Usage: sudo scripts/kit/run.sh scripts/install/7zip.ts
// Installs the latest 7-Zip release to /opt/7zip and links 7zz and 7zzs into /usr/local/bin.

import {
    constants,
    mkdtemp,
} from 'node:fs/promises';

import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

import { replaceSymlink } from '../libs/fs';
import {
    downloadGithubReleaseAsset,
    fetchLatestGithubRelease,
} from '../libs/github-release';
import {
    assertRoot,
    getLinuxArch,
} from '../libs/system';

const binaries = [
    '7zz',
    '7zzs',
];

const binDir = new Path('/usr/local/bin');
const installDir = new Path('/opt/7zip');

assertRoot();
const arch = getLinuxArch();
logger.info('Resolving the latest 7-Zip release...');
const release = await fetchLatestGithubRelease('ip7z/7zip', /^\d+\.\d+$/);
const filename = `7z${release.tag_name.replace('.', '')}-linux-${arch}.tar.xz`;
logger.info(`Downloading 7-Zip ${release.tag_name} for Linux ${arch}...`);
const archive = await downloadGithubReleaseAsset(release, filename);

// Extracted next to the install directory so the swap is a rename on one filesystem.
await installDir.parent.mkdir({ recursive: true });
const stagingDir = new Path(await mkdtemp(`${installDir.value}.tmp-`));
try {
    const archivePath = stagingDir.join(filename);
    await archivePath.writeFile(archive);
    await execa(
        'tar',
        [
            '-xf',
            archivePath.value,
            '-C',
            stagingDir.value,
            '--no-same-owner',
        ],
    );

    await archivePath.rm();
    for (const binary of binaries) {
        await stagingDir.join(binary).access(constants.X_OK).catch(() => {
            throw new Error(`Archive ${filename} has no executable ${binary}.`);
        });
    }

    await execa(
        'chmod',
        [
            '-R',
            'u=rwX,go=rX',
            stagingDir.value,
        ],
    );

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

await binDir.mkdir({ recursive: true });
for (const binary of binaries) await replaceSymlink(binDir.join(binary), installDir.join(binary));
logger.success(`7-Zip ${release.tag_name} installed: ${binaries.map((binary) => binDir.join(binary).value).join(', ')}`);
