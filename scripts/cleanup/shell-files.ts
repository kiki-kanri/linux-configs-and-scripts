import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';

import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

import type { CleanupTask } from '../libs/cleanup';
import { run } from '../libs/exec';
import { replaceFile } from '../libs/fs';
import { readSupportedOsRelease } from '../libs/system';
import { listLoginUsers } from '../libs/users';

// Earlier versions replaced the distribution's shell startup files with their own. system/shell.ts now installs those
// settings into /etc/profile.d and /etc/bashrc.d, so the files go back to what the distribution ships. Run
// system/shell.ts afterwards: it adds its loader to the restored ~/.bashrc files.

interface Target {
    /** The file earlier versions installed here, relative to the reference directory. */
    legacy: string;
    /** A line only the earlier versions' file has. */
    marker: RegExp;
    path: Path;
    /** Where the distribution's file comes from: base-files keeps a copy on the host, bash ships its as conffiles. */
    stock: { baseFiles: string } | { bashPackage: string };
    /** Home directory files are written as their owner. */
    user?: string;
    /** Whether the lines the host added go to `<path>.old`; a copy in /etc/skel would land in every new home. */
    writesOld: boolean;
}

const baseFilesDir = new Path('/usr/share/base-files');
const bashrcMarker = /lsd --color=auto/;
const legacyUmaskPath = new Path('/etc/profile.d/99-security-umask.sh');
const referencesDir = new Path(import.meta.dir, 'shell-files');

async function listLegacyTargets() {
    const targets: Target[] = [
        {
            legacy: 'etc/bash.bashrc',
            marker: /CUDA Environment Variables/,
            path: new Path('/etc/bash.bashrc'),
            stock: { bashPackage: 'etc/bash.bashrc' },
            writesOld: true,
        },
        {
            legacy: 'etc/profile',
            marker: /tabs -4|\/bin:\/usr\/local\/sbin/,
            path: new Path('/etc/profile'),
            stock: { baseFiles: 'profile' },
            writesOld: true,
        },
        {
            legacy: 'etc/skel/.bashrc',
            marker: bashrcMarker,
            path: new Path('/etc/skel/.bashrc'),
            stock: { bashPackage: 'etc/skel/.bashrc' },
            writesOld: false,
        },
        {
            legacy: 'root/.bashrc',
            marker: bashrcMarker,
            path: new Path('/root/.bashrc'),
            stock: { baseFiles: 'dot.bashrc' },
            writesOld: true,
        },
        {
            legacy: 'root/.profile',
            marker: /HOME\/\.local\/bin/,
            path: new Path('/root/.profile'),
            stock: { baseFiles: 'dot.profile' },
            writesOld: true,
        },
    ];

    // Their ~/.profile came from a skeleton file that matched the distribution's.
    for (const { home, name } of await listLoginUsers()) {
        if (name === 'root') continue;
        targets.push({
            legacy: 'etc/skel/.bashrc',
            marker: bashrcMarker,
            path: home.join('.bashrc'),
            stock: { bashPackage: 'etc/skel/.bashrc' },
            user: name,
            writesOld: true,
        });
    }

    const legacyTargets: Target[] = [];
    for (const target of targets) {
        if (await target.path.exists() && target.marker.test(await target.path.readFile('utf8'))) legacyTargets.push(target);
    }

    return legacyTargets;
}

/** The lines of `path` that the earlier versions' file lacks, whitespace aside: what the host added or changed. */
async function readHostLines(path: Path, legacyPath: Path) {
    const { stdout } = await execa({
        reject: false,
        stripFinalNewline: false,
    })`diff --ignore-all-space --changed-group-format=%> --unchanged-group-format= ${legacyPath.value} ${path.value}`;

    return stdout;
}

async function write(target: Target, path: Path, data: string) {
    if (!target.user) return await replaceFile(path, data, 0o644);
    await execa({
        input: data,
        stdio: [
            'pipe',
            'inherit',
            'inherit',
        ],
    })`runuser -u ${target.user} -- sh -c ${'cat >"$1"'} sh ${path.value}`;
}

export const task: CleanupTask = {
    description: 'the shell startup files earlier versions replaced, restoring the distribution\'s',
    isPresent: async () => await legacyUmaskPath.exists() || (await listLegacyTargets()).length > 0,
    remove: async () => {
        const targets = await listLegacyTargets();
        const variantDir = referencesDir.join((await readSupportedOsRelease()).id === 'ubuntu' ? 'ubuntu' : 'pve');
        const packageDir = new Path(await mkdtemp(new Path(tmpdir(), 'bash-package-').value));
        try {
            if (targets.some((target) => 'bashPackage' in target.stock)) {
                // As root: the sandbox user cannot write into the temporary directory.
                await run({ cwd: packageDir.value })`apt-get download --option APT::Sandbox::User=root bash`;
                const [archive] = await packageDir.readdir();
                await run`dpkg-deb --extract ${packageDir.join(archive!).value} ${packageDir.value}`;
            }

            for (const target of targets) {
                const stockPath = 'baseFiles' in target.stock ? baseFilesDir.join(target.stock.baseFiles) : packageDir.join(target.stock.bashPackage);
                const stock = await stockPath.readFile('utf8');
                if (target.writesOld) {
                    const hostLines = await readHostLines(target.path, variantDir.join(target.legacy));
                    if (hostLines) await write(target, target.path.withName(`${target.path.basename()}.old`), hostLines);
                }

                await write(target, target.path, stock);
            }
        } finally {
            await packageDir.rm({
                force: true,
                recursive: true,
            });
        }

        // system/shell.ts installs umask.sh in its place.
        await legacyUmaskPath.rm({ force: true });
    },
};
