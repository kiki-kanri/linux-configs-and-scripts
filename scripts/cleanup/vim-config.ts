import { Path } from '@kikiutils/shared/classes/path';

import type { CleanupTask } from '../libs/cleanup';
import { restorePackageConffile } from '../libs/dpkg';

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

export const task: CleanupTask = {
    description: 'the replaced /etc/vim/vimrc and its three legacy modules',
    isPresent: async () => {
        if (await isLegacyVimrc()) return true;
        for (const name of moduleNames) if (await modulesDir.join(name).exists()) return true;
        return false;
    },
    remove: async () => {
        if (await isLegacyVimrc()) await restorePackageConffile('vim-common', vimrcPath.value);
        if (!await modulesDir.exists()) return;
        for (const name of moduleNames) await modulesDir.join(name).rm({ force: true });
        if ((await modulesDir.readdir()).length === 0) await modulesDir.rmdir();
    },
};
