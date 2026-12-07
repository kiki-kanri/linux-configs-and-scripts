import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';

import type { CleanupTask } from '../libs/cleanup';
import { run } from '../libs/exec';

// Earlier versions copied their helper scripts into /scripts, next to the clone of this repository, and ran one of them
// at boot from /etc/rc.local. The scripts here replace them and run from the clone. Anything else in /scripts is the
// administrator's and stays.
const scriptsDir = new Path('/scripts');
const legacyFiles = [
    'cleanup-system.sh',
    'create-user.sh',
    'ensure-ssh-host-keys.sh',
    'expand-disk-space.sh',
    'init.sh',
    'libs/command.sh',
    'libs/common.sh',
    'libs/log.sh',
    'purge-all-data-and-shutdown.sh',
    'remove-user.sh',
    'upgrade-packages.sh',
].map((file) => scriptsDir.join(file));

const hostKeysCommand = '/scripts/ensure-ssh-host-keys.sh';
const hostKeysUnitPath = new Path('/etc/systemd/system/ssh-host-keys.service');
const rcLocalPath = new Path('/etc/rc.local');
// What an administrator may have added to systemd's rc-local.service, which only runs while /etc/rc.local exists.
const rcLocalUnitOverrides = [
    new Path('/etc/systemd/system/rc-local.service'),
    new Path('/etc/systemd/system/rc-local.service.d'),
];

// What the earlier versions' rc.local held besides the command: the shebang and comments, and the main function.
const rcLocalBoilerplate = /^(?:#.*|set -euo pipefail|main\(\) \{|\}|main "\$@"|exit 0)?$/;

async function listPresentFiles() {
    const present: Path[] = [];
    for (const file of legacyFiles) {
        if (await file.exists()) present.push(file);
    }

    return present;
}

/** `legacy`: nothing but what earlier versions wrote. `edited`: it runs their script next to the administrator's lines. */
async function readRcLocalState() {
    if (!await rcLocalPath.exists()) return 'none';
    // Comments are among the boilerplate, so a call that was commented out does not count.
    const commands = (await rcLocalPath.readFile('utf8')).split('\n').map((line) => line.trim()).filter((line) => !rcLocalBoilerplate.test(line));
    if (commands.length > 0 && commands.every((command) => command === hostKeysCommand || command === `exec ${hostKeysCommand}`)) return 'legacy';
    // By name, so that a call through another path counts.
    return commands.some((command) => command.includes('ensure-ssh-host-keys.sh')) ? 'edited' : 'none';
}

export const task: CleanupTask = {
    description: 'the helper scripts earlier versions copied into /scripts, and the /etc/rc.local that ran one of them together with its rc-local.service',
    isPresent: async () => (await listPresentFiles()).length > 0 || await readRcLocalState() !== 'none',
    remove: async ({ force }) => {
        const rcLocalState = await readRcLocalState();
        if (rcLocalState === 'edited') {
            throw new Error(`${rcLocalPath.value} runs ${hostKeysCommand} next to other commands; remove that line by hand, then rerun.`);
        }

        // The unit generates missing host keys at boot in place of the script.
        if (!force && !await hostKeysUnitPath.exists()) {
            throw new Error(`${hostKeysUnitPath.value} is missing; run scripts/security/ssh.ts first.`);
        }

        // Before the script it runs, so that a boot in between does not fail on a missing file.
        if (rcLocalState === 'legacy') {
            await rcLocalPath.rm();
            // The unit is systemd's own and a generator starts it for an executable /etc/rc.local, so there is no
            // unit file to remove: the reload drops it from the next boots and the stop from this one.
            await run`systemctl daemon-reload`;
            await run`systemctl stop rc-local.service`;
            for (const path of rcLocalUnitOverrides) {
                if (await path.exists()) logger.warn(`${path.value} is not from these scripts and stays; without ${rcLocalPath.value} it no longer applies.`);
            }
        }

        for (const file of await listPresentFiles()) await file.rm();
        const libsDir = scriptsDir.join('libs');
        if (await libsDir.exists() && (await libsDir.readdir()).length === 0) await libsDir.rmdir();
    },
};
