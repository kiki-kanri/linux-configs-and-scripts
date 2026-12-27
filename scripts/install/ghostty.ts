// Usage: sudo scripts/kit/run.sh scripts/install/ghostty.ts

import { Command } from '@commander-js/extra-typings';
import { installMissingPackages } from '@kikiutils/scripts-kit/linux/apt';
import {
    listLoginUsers,
    writeFileAsUser,
} from '@kikiutils/scripts-kit/linux/users';
import { logger } from '@kikiutils/scripts-kit/logger';
import { assertRoot } from '@kikiutils/scripts-kit/system';

import { installConf } from '../libs/conf';
import { setMarkedBlock } from '../libs/marked-block';
import { markApplied } from '../libs/state';

// Ghostty reads no system-wide file. The last value of a setting wins, so lines the user adds below the block override it.
const settings = `
# Selected text goes to the clipboard, which the right click pastes; without a message for every selection.
copy-on-select = clipboard
right-click-action = paste
app-notifications = no-clipboard-copy
# As in Windows Terminal: Ctrl+C copies a selection and clears it, so that the next one interrupts, as it does without a selection.
keybind = performable:ctrl+c=copy_to_clipboard
keybind = performable:ctrl+v=paste_from_clipboard
selection-clear-on-copy = true
theme = /etc/ghostty/themes/Campbell
# The kernel counts waiting on io_uring, the default, as I/O wait, so an idle terminal looks like a busy disk.
async-backend = epoll
`;

new Command().description('Installs the Ghostty terminal from the distribution, which Ubuntu offers from 26.04, and makes it the default terminal, which Open in Terminal on Ubuntu\'s desktop and in Files and Ctrl+Alt+T start. Adds settings to every regular user\'s Ghostty configuration, keeping what is there: selecting copies, the right click pastes, and Ctrl+C, Ctrl+V and the colors are as in Windows Terminal.').parse();

assertRoot();
await installMissingPackages([
    'ghostty',
    'xdg-terminal-exec',
]);

await installConf('etc/ghostty/themes/Campbell', 0o644);
await installConf('usr/local/share/applications/linux-configs-ghostty.desktop', 0o644);
await installConf('etc/xdg/xdg-terminals.list', 0o644);
for (const {
    home,
    name,
    uid,
} of await listLoginUsers()) {
    if (uid === 0) continue;
    const configDir = home.join('.config/ghostty');
    // Ghostty reads both, the older name first.
    const oldPath = configDir.join('config');
    const newPath = configDir.join('config.ghostty');
    const path = await oldPath.exists() && !await newPath.exists() ? oldPath : newPath;
    await writeFileAsUser(name, path, setMarkedBlock(await path.readFileIfExists('utf8') ?? '', 'settings', settings));
    logger.success(`${name}: settings written to ${path.value}.`);
}

await markApplied();
logger.success('Ghostty installed. Close all its windows to apply the settings.');
