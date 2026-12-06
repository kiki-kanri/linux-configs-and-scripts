import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';

import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

import type { CleanupTask } from '../libs/cleanup';
import { replaceFile } from '../libs/fs';

// Every earlier version replaced the package's /etc/vim/vimrc, each with different content, so it either skipped
// system/vim.ts's vimrc.local or overrode it; the last one also added /etc/vim/vimrc.d.
const packageName = 'vim-common';
const vimrcPath = new Path('/etc/vim/vimrc');
const modulesDir = new Path('/etc/vim/vimrc.d');
const moduleNames = [
    'indentation.vim',
    'options.vim',
    'workflow.vim',
];

async function isVimrcChanged() {
    // dpkg prints one line per file that differs from the package.
    const { stdout } = await execa({ reject: false })`dpkg --verify ${packageName}`;
    return stdout.split('\n').some((line) => line.endsWith(` ${vimrcPath.value}`));
}

/**
 * Copies the file out of the installed version's archive. Reinstalling the package instead would upgrade it when a
 * newer version is available, and does nothing, successfully, when the installed one can no longer be downloaded.
 */
async function restoreVimrc() {
    // Prints "<package>\t<version>".
    const { stdout } = await execa`dpkg-query --show ${packageName}`;
    const version = stdout.split('\t')[1]!;
    const dir = new Path(await mkdtemp(new Path(tmpdir(), `${packageName}-`).value));
    try {
        const download = await execa({
            cwd: dir.value,
            reject: false,
        })`apt-get download ${packageName}=${version}`;

        if (download.failed) {
            throw new Error(`Cannot download ${packageName} ${version}, likely because the mirrors only carry a newer version: ${download.stderr}. Run apt-get update and apt-get install --only-upgrade ${packageName}, then rerun.`);
        }

        const [archive] = await dir.readdir();
        await execa`dpkg-deb --extract ${dir.join(archive!).value} ${dir.value}`;
        await replaceFile(vimrcPath, await dir.join(vimrcPath.value.slice(1)).readFile(), 0o644);
    } finally {
        await dir.rm({
            force: true,
            recursive: true,
        });
    }
}

export const task: CleanupTask = {
    description: 'the replaced /etc/vim/vimrc and the legacy modules in /etc/vim/vimrc.d',
    isPresent: async () => {
        if (await isVimrcChanged()) return true;
        for (const name of moduleNames) if (await modulesDir.join(name).exists()) return true;
        return false;
    },
    remove: async () => {
        if (await isVimrcChanged()) await restoreVimrc();
        if (!await modulesDir.exists()) return;
        for (const name of moduleNames) await modulesDir.join(name).rm({ force: true });
        if ((await modulesDir.readdir()).length === 0) await modulesDir.rmdir();
    },
};
