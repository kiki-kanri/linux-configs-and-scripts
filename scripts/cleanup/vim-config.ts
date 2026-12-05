import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';

import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

import type { CleanupTask } from '../libs/cleanup';
import { replaceFile } from '../libs/fs';

// Earlier versions replaced the package's /etc/vim/vimrc, which then no longer loaded system/vim.ts's vimrc.local or
// overrode it afterwards, and added /etc/vim/vimrc.d.
const vimrcPath = new Path('/etc/vim/vimrc');
const modulesDir = new Path('/etc/vim/vimrc.d');
const moduleNames = [
    'indentation.vim',
    'options.vim',
    'workflow.vim',
];

const legacyMarkers = [
    // toolkit version
    `let s:config_dir = expand('<sfile>:p:h') . '/vimrc.d'`,
    // PVE bootstrap version
    '" --- Base themes and display ---',
];

async function isLegacyVimrc() {
    if (!await vimrcPath.exists()) return false;
    const config = await vimrcPath.readFile('utf8');
    return legacyMarkers.some((marker) => config.includes(marker));
}

async function restorePackagedVimrc() {
    const dir = new Path(await mkdtemp(new Path(tmpdir(), 'vim-common-').value));
    try {
        // Match dpkg's conffile checksum even when APT offers a newer version.
        const { stdout } = await execa(
            'dpkg-query',
            [
                '--show',
                'vim-common',
            ],
        );

        const [, version] = stdout.split('\t');
        const download = await execa(
            'apt-get',
            [
                'download',
                `vim-common=${version}`,
            ],
            {
                cwd: dir.value,
                reject: false,
            },
        );

        if (download.failed) {
            throw new Error(
                `Cannot download vim-common ${version}, likely because the mirrors only carry a newer version: ${download.stderr}. Run apt-get update and apt-get install --only-upgrade vim-common, then rerun this cleanup.`,
            );
        }

        const [archive] = await dir.readdir();
        await execa(
            'dpkg-deb',
            [
                '--extract',
                dir.join(archive!).value,
                dir.value,
            ],
        );

        await replaceFile(vimrcPath, await dir.join('etc/vim/vimrc').readFile(), 0o644);
    } finally {
        await dir.rm({
            recursive: true,
            force: true,
        });
    }
}

export const task: CleanupTask = {
    description: 'the replaced /etc/vim/vimrc and its three legacy modules',
    isPresent: async () => {
        if (await isLegacyVimrc()) return true;
        for (const name of moduleNames) if (await modulesDir.join(name).exists()) return true;
        return false;
    },
    remove: async () => {
        if (await isLegacyVimrc()) await restorePackagedVimrc();
        if (!await modulesDir.exists()) return;
        for (const name of moduleNames) await modulesDir.join(name).rm({ force: true });
        if ((await modulesDir.readdir()).length === 0) await modulesDir.rmdir();
    },
};
