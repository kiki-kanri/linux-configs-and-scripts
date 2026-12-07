import { Path } from '@kikiutils/shared/classes/path';

import type { CleanupTask } from '../libs/cleanup';
import { run } from '../libs/exec';
import { replaceFile } from '../libs/fs';

// Earlier versions replaced the main file with their own settings. security/ssh.ts sets every one of them in its
// drop-in, but the Port line left in the main file would keep that port open after ssh.ts moves sshd to another.
const mainPath = new Path('/etc/ssh/sshd_config');
// The copy the package installs the main file from.
const packagedMainPath = new Path('/usr/share/openssh/sshd_config');
const dropInPath = new Path('/etc/ssh/sshd_config.d/00-linux-configs.conf');

export const task: CleanupTask = {
    description: 'the /etc/ssh/sshd_config earlier versions replaced and gave a Port line, restoring the packaged one',
    // A main file changed in other ways is the administrator's or the hosting provider's and stays.
    isPresent: async () => /^\s*Port\s/im.test(await mainPath.readFile('utf8')),
    remove: async ({ force }) => {
        // Without the drop-in the packaged file would put sshd back on port 22 with its default logins.
        if (!force && !await dropInPath.exists()) {
            throw new Error(`${dropInPath.value} is missing; run scripts/security/ssh.ts first.`);
        }

        const previous = await mainPath.readFile('utf8');
        await replaceFile(mainPath, await packagedMainPath.readFile('utf8'), 0o644);
        try {
            await run`sshd -t`;
        } catch (error) {
            await replaceFile(mainPath, previous, 0o644);
            throw error;
        }

        // No restart: the drop-in already decided every setting the old file had, so what sshd runs with is unchanged.
    },
};
