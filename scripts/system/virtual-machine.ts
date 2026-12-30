// Usage: sudo scripts/kit/run.sh scripts/system/virtual-machine.ts [--guest-agent <yes|no>]

import { Command } from '@commander-js/extra-typings';
import {
    run,
    runParsed,
} from '@kikiutils/scripts-kit/exec';
import {
    installMissingPackages,
    isPackageInstalled,
} from '@kikiutils/scripts-kit/linux/apt';
import { isContainer } from '@kikiutils/scripts-kit/linux/os';
import { logger } from '@kikiutils/scripts-kit/logger';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';

import {
    removePackages,
    removeSnaps,
} from '../libs/packages';
import {
    resolveYesNo,
    yesNoOption,
} from '../libs/prompt';
import { markApplied } from '../libs/state';

const guestAgent = 'qemu-guest-agent';

const options = new Command()
    .description('On a virtual machine, with or without a desktop, removes the firmware updaters, which only serve physical hardware: fwupd and Ubuntu\'s Firmware Updater snap, with every package nothing needs any more. Where the host has turned on the QEMU guest agent\'s channel, as Proxmox VE and libvirt can, also installs the agent. Does nothing on a physical machine or in a container.')
    .addOption(yesNoOption('--guest-agent <yes|no>', 'whether to install the QEMU guest agent, through which the host shuts the machine down and freezes its file systems for backups, and can also run commands in it as root; without it, asked when run from a terminal and installed otherwise'))
    .parse()
    .opts();

assertRoot();
// Apart from the container check, as --vm also answers for the machine a container runs on.
if (!await isContainer() && (await runParsed({ reject: false })`systemd-detect-virt --vm --quiet`).exitCode === 0) {
    if (await new Path('/dev/virtio-ports/org.qemu.guest_agent.0').exists() && !await isPackageInstalled(guestAgent)) {
        const install = await resolveYesNo({
            default: true,
            message: 'Install the QEMU guest agent? The host can then shut this machine down cleanly and make consistent backups, but also run commands in it as root',
            value: options.guestAgent,
        });

        if (install) {
            await installMissingPackages([guestAgent]);
            // Its udev rule starts it at every boot; Debian's package leaves it stopped until then.
            await run`systemctl start qemu-guest-agent.service`;
        }
    }

    // Before fwupd, which it is a front end for.
    await removeSnaps(['firmware-updater']);
    await removePackages(
        [
            'fwupd',
            'fwupd-signed',
            // GNOME Software's, which would hold back fwupd.
            'gnome-software-plugin-fwupd',
        ],
        { autoremove: true },
    );

    logger.success('Set up for a virtual machine.');
} else {
    logger.info('Not a virtual machine; nothing to do.');
}

await markApplied();
