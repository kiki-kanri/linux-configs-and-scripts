// Usage: sudo scripts/kit/run.sh scripts/install/golang.ts [--yes]

import { mkdtemp } from 'node:fs/promises';

import { Command } from '@commander-js/extra-typings';
import { confirm } from '@inquirer/prompts';
import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';
import axios from 'axios';
import { execa } from 'execa';

import * as paths from '../constants/paths';
import { installConf } from '../libs/conf';
import { downloadVerified } from '../libs/download';
import { replaceSymlink } from '../libs/fs';
import {
    assertRoot,
    getDebianArch,
} from '../libs/system';

interface GoRelease {
    files: Array<{ arch: string; filename: string; kind: string; os: string; sha256: string }>;
    version: string;
}

// Linked into /usr/local/bin rather than put on PATH by a profile script, which only login shells read: cron, systemd
// units and `ssh host command` would not find them.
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

async function confirmUpdate(from: string, to: string) {
    if (!process.stdin.isTTY) throw new Error(`${from} is installed and ${to} is out; no terminal to ask on, so pass --yes to update.`);
    return await confirm({
        default: true,
        message: `Update ${from} to ${to}?`,
    });
}

assertRoot();
const arch = getDebianArch();
// Where `go install` puts a user's commands.
await installConf('etc/profile.d/golang.sh', 0o644);
logger.info('Resolving the latest Go release...');
// Stable releases, newest first.
const response = await axios.get<GoRelease[]>('https://go.dev/dl/?mode=json', { validateStatus: null });
if (response.status !== 200) throw new Error(`Failed to list the Go releases: HTTP ${response.status}.`);
const [release] = response.data;
const file = release?.files.find((file) => file.kind === 'archive' && file.os === 'linux' && file.arch === arch);
if (!release || !file) throw new Error(`go.dev lists no Linux ${arch} archive for the latest release.`);

const versionPath = installDir.join('VERSION');
const installed = await versionPath.exists() ? (await versionPath.readFile('utf8')).split('\n')[0] : undefined;
if (installed === release.version) {
    logger.success(`${installed} is already the latest.`);
} else if (installed && !options.yes && !await confirmUpdate(installed, release.version)) {
    logger.info(`Kept ${installed}.`);
} else {
    logger.info(`Downloading ${release.version} for Linux ${arch}...`);
    // The checksum comes from go.dev, the archive from the download host it redirects to.
    const archive = await downloadVerified(`https://go.dev/dl/${file.filename}`, file.sha256, file.filename);

    // Extracted next to the install directory so the swap is a rename on one filesystem.
    const stagingDir = new Path(await mkdtemp(`${installDir.value}.tmp-`));
    try {
        const archivePath = stagingDir.join(file.filename);
        await archivePath.writeFile(archive);
        await execa`tar -xf ${archivePath.value} -C ${stagingDir.value} --no-same-owner`;
        // Not unpacked over the old tree: files a release dropped would stay and break the toolchain.
        await installDir.rm({
            force: true,
            recursive: true,
        });

        await stagingDir.join('go').rename(installDir);
    } finally {
        await stagingDir.rm({
            force: true,
            recursive: true,
        });
    }

    await paths.system.localBin.mkdir({ recursive: true });
    for (const binary of binaries) await replaceSymlink(paths.system.localBin.join(binary), installDir.join('bin', binary));
    logger.success(`${release.version} installed: ${binaries.map((binary) => paths.system.localBin.join(binary).value).join(', ')}`);
}
