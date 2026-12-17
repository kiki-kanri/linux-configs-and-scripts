// Usage: sudo scripts/kit/run.sh scripts/install/golang.ts [--yes]

import { Command } from '@commander-js/extra-typings';
import {
    downloadVerified,
    httpGet,
} from '@kikiutils/scripts-kit/download';
import { replaceDirectoryFromArchive } from '@kikiutils/scripts-kit/files';
import { getArch } from '@kikiutils/scripts-kit/linux/os';
import { logger } from '@kikiutils/scripts-kit/logger';
import {
    assertInteractive,
    confirm,
} from '@kikiutils/scripts-kit/prompt';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';

import * as paths from '../constants/paths';
import { installConf } from '../libs/conf';
import { markApplied } from '../libs/state';

interface GoRelease {
    files: Array<{ arch: string; filename: string; kind: string; os: string; sha256: string }>;
    version: string;
}

// Linked into /usr/local/bin rather than put on PATH by a profile script, which only login shells read: cron, systemd units and `ssh host command` would not find them.
const binaries = [
    'go',
    'gofmt',
];

const installDir = new Path('/usr/local/go');

const options = new Command()
    .description('Installs the latest Go release to /usr/local/go for every user. One toolchain is enough: a project that asks for a newer one makes go download it into the user\'s module cache. Rerun to update; an installation that is already the latest is left alone.')
    .option('-y, --yes', 'update an older installation without asking')
    .parse()
    .opts();

assertRoot();
const arch = getArch('debian');
await installConf('etc/profile.d/golang.sh', 0o644);
logger.info('Resolving the latest Go release...');
// Stable releases, newest first.
const [release] = await httpGet<GoRelease[]>('https://go.dev/dl/?mode=json', 'fetch the Go release list');
const file = release?.files.find((file) => file.kind === 'archive' && file.os === 'linux' && file.arch === arch);
if (!release || !file) throw new Error(`go.dev lists no Linux ${arch} archive for the latest release.`);

const versionPath = installDir.join('VERSION');
const installed = (await versionPath.readFileIfExists('utf8'))?.split('\n')[0];
if (installed && installed !== release.version) assertInteractive(`pass --yes to update ${installed} to ${release.version}`, options.yes);
if (installed === release.version) {
    logger.success(`${installed} is already the latest.`);
} else if (
    installed
    && !await confirm({
        default: true,
        message: `Update ${installed} to ${release.version}?`,
        yes: options.yes,
    })
) {
    logger.info(`Kept ${installed}.`);
} else {
    logger.info(`Downloading ${release.version} for Linux ${arch}...`);
    // The checksum comes from go.dev, the archive from the download host it redirects to.
    const archive = await downloadVerified(`https://go.dev/dl/${file.filename}`, file.sha256, file.filename);

    await replaceDirectoryFromArchive(installDir, archive, file.filename, async (extractedDir) => extractedDir.join('go'));
    logger.success(`${release.version} installed: ${binaries.map((binary) => paths.system.localBinDir.join(binary).value).join(', ')}`);
}

// Also when nothing was downloaded, so a rerun restores links an interrupted run or a user left missing.
for (const binary of binaries) await paths.system.localBinDir.join(binary).replaceSymlink(installDir.join('bin', binary));
await markApplied();
