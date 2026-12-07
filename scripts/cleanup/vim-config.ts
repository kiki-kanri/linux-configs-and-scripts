import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

import { withPackageFiles } from '../libs/apt';
import { anyExists } from '../libs/cleanup';
import type { CleanupTask } from '../libs/cleanup';
import { replaceFile } from '../libs/fs';

// Every earlier version replaced the package's /etc/vim/vimrc, each with different content, so it either skipped
// system/vim.ts's vimrc.local or overrode it; the last one also added /etc/vim/vimrc.d.
const packageName = 'vim-common';
const vimrcPath = new Path('/etc/vim/vimrc');
const modulesDir = new Path('/etc/vim/vimrc.d');
const modulePaths = [
    'indentation.vim',
    'options.vim',
    'workflow.vim',
].map((name) => modulesDir.join(name));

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
    await withPackageFiles(
        `${packageName}=${version}`,
        async (root) => {
            await replaceFile(vimrcPath, await root.join(vimrcPath.value.slice(1)).readFile(), 0o644);
        },
    );
}

export const task: CleanupTask = {
    description: 'the replaced /etc/vim/vimrc and the legacy modules in /etc/vim/vimrc.d',
    isPresent: async () => await isVimrcChanged() || await anyExists(modulePaths),
    remove: async () => {
        if (await isVimrcChanged()) await restoreVimrc();
        if (!await modulesDir.exists()) return;
        for (const path of modulePaths) await path.rm({ force: true });
        if ((await modulesDir.readdir()).length === 0) await modulesDir.rmdir();
    },
};
