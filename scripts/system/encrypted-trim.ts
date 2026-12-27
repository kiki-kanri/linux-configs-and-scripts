// Usage: sudo scripts/kit/run.sh scripts/system/encrypted-trim.ts [--allow <yes|no>]

import { Command } from '@commander-js/extra-typings';
import {
    runInherited,
    runParsed,
} from '@kikiutils/scripts-kit/exec';
import { isContainer } from '@kikiutils/scripts-kit/linux/os';
import { logger } from '@kikiutils/scripts-kit/logger';
import { resolveValue } from '@kikiutils/scripts-kit/prompt';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';

import { markApplied } from '../libs/state';

interface BlockDevice {
    'disc-max': number;
    'kname': string;
    'name': string;
    'pkname': null | string;
    'type': string;
}

const options = new Command()
    .description('Lets open LUKS2 volumes pass TRIM on to a disk that supports it, which encryption blocks by default: an SSD then knows which blocks are free, and a virtual disk can shrink. Asks for each volume\'s passphrase and stores the setting in its header. Does nothing where there is no such volume.')
    .option('--allow <yes|no>', 'whether to allow it; whoever can read the disk then sees which blocks are free, but not what the others hold; without it, asked when run from a terminal and left off otherwise')
    .parse()
    .opts();

/** The open LUKS2 volumes that do not pass TRIM on, though the device under them supports it. */
async function listBlockingVolumes() {
    // A container sees its host's devices.
    if (await isContainer()) return [];
    const { stdout } = await runParsed`lsblk --bytes --json --list --output DISC-MAX,KNAME,NAME,PKNAME,TYPE --paths`;
    const { blockdevices } = JSON.parse(stdout) as { blockdevices: BlockDevice[] };
    const volumes: string[] = [];
    for (const device of blockdevices) {
        if (device.type !== 'crypt' || device['disc-max'] > 0) continue;
        const parent = blockdevices.find(({ kname }) => kname === device.pkname);
        // Only LUKS2 has a header that can hold the setting.
        if (parent && parent['disc-max'] > 0 && (await runParsed({ reject: false })`cryptsetup isLuks --type luks2 ${parent.name}`).exitCode === 0) volumes.push(new Path(device.name).basename());
    }

    return volumes;
}

assertRoot();
const volumes = await listBlockingVolumes();
if (volumes.length > 0) {
    const allow = await resolveValue({
        default: 'no',
        choices: [
            'yes',
            'no',
        ],
        message: `TRIM through the encryption of ${volumes.join(', ')}, which shows whoever can read the disk how much is in use`,
        value: options.allow,
    });

    if (allow === 'yes') {
        for (const volume of volumes) await runInherited`cryptsetup refresh --allow-discards --persistent ${volume}`;
        // LVM reads what the volume under it supports only when it is activated.
        logger.success('TRIM allowed; it reaches every file system from the next boot, weekly through fstrim.timer.');
    }
} else {
    logger.info('No encrypted volume blocks TRIM; nothing to do.');
}

await markApplied();
