// Usage: sudo scripts/kit/run.sh scripts/install/shfmt.ts
// Installs the latest shfmt release to /usr/local/bin.

import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

import { replaceFile } from '../libs/fs';
import {
    downloadGithubReleaseAsset,
    fetchLatestGithubRelease,
} from '../libs/github-release';
import {
    assertRoot,
    getLinuxArch,
} from '../libs/system';

const binPath = new Path('/usr/local/bin/shfmt');

assertRoot();
const arch = getLinuxArch() === 'x64' ? 'amd64' : 'arm64';
logger.info('Resolving the latest shfmt release...');
const release = await fetchLatestGithubRelease('mvdan/sh', /^v\d+\.\d+\.\d+$/);
logger.info(`Downloading shfmt ${release.tag_name} for Linux ${arch}...`);
const binary = await downloadGithubReleaseAsset(release, `shfmt_${release.tag_name}_linux_${arch}`);
await replaceFile(binPath, binary, 0o755);
const { stdout: version } = await execa(binPath.value, ['--version']);
logger.success(`shfmt installed: ${version}`);
