// Usage: sudo scripts/kit/run.sh scripts/install/shfmt.ts

import { Command } from '@commander-js/extra-typings';
import {
    downloadGithubReleaseAsset,
    fetchLatestGithubRelease,
} from '@kikiutils/scripts-kit/download';
import { getDebianArch } from '@kikiutils/scripts-kit/linux/system';
import { logger } from '@kikiutils/scripts-kit/logger';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { execa } from 'execa';

import * as paths from '../constants/paths';
import { markApplied } from '../libs/state';

const binPath = paths.system.localBin.join('shfmt');

new Command().description('Installs the latest shfmt release to /usr/local/bin.').parse();

assertRoot();
const arch = getDebianArch();
logger.info('Resolving the latest shfmt release...');
const release = await fetchLatestGithubRelease('mvdan/sh', /^v\d+\.\d+\.\d+$/);
logger.info(`Downloading shfmt ${release.tag_name} for Linux ${arch}...`);
const binary = await downloadGithubReleaseAsset(release, `shfmt_${release.tag_name}_linux_${arch}`);
await binPath.replaceFile(binary, 0o755);
const { stdout: version } = await execa`${binPath.value} --version`;
await markApplied();
logger.success(`shfmt installed: ${version}`);
