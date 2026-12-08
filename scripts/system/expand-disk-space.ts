// Usage: sudo scripts/kit/run.sh scripts/system/expand-disk-space.ts [mount-point]

import { Command } from '@commander-js/extra-typings';
import {
    execaParsed,
    run,
} from '@kikiutils/scripts-kit/exec';
import { updateAptIndex } from '@kikiutils/scripts-kit/linux/apt';
import { isPackageInstalled } from '@kikiutils/scripts-kit/linux/dpkg';
import { logger } from '@kikiutils/scripts-kit/logger';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

/** A device as `lsblk --inverse` lists it: `children` are the devices it sits on. */
interface BlockDevice {
    children?: BlockDevice[];
    kname: string;
    name: string;
    type: string;
}

const program = new Command()
    .description('Grows a mounted file system into the space its disk gained, for a virtual machine or cloud instance whose disk was enlarged: the partition, the LVM physical and logical volume, then the file system, whichever of them the mount point sits on. Works while mounted; ext2/3/4, XFS and Btrfs. On LVM, the logical volume also takes the free extents the volume group already had.')
    .argument('[mount-point]', 'the file system to grow', '/')
    .parse();

const [mountPoint] = program.processedArgs;

function formatSize(bytes: number) {
    return `${(bytes / 2 ** 30).toFixed(2)} GiB`;
}

/** Grows `device` after the devices under it, so each layer sees the space the one below gained. */
async function growDevice(device: BlockDevice) {
    for (const parent of device.children ?? []) await growDevice(parent);
    const sysPath = new Path('/sys/class/block', new Path(device.kname).basename());
    if (device.type === 'disk') {
        // A SCSI disk enlarged while the machine runs keeps reporting its old size until asked; other buses notice.
        const rescanPath = sysPath.join('device/rescan');
        if (await rescanPath.exists()) await rescanPath.writeFile('1');
    } else if (device.type === 'part') {
        if (!await isPackageInstalled('cloud-guest-utils')) {
            await updateAptIndex();
            await run`apt-get install -y cloud-guest-utils`;
        }

        const number = (await sysPath.join('partition').readFile('utf8')).trim();
        const result = await execa({
            all: true,
            reject: false,
        })`growpart ${device.children![0]!.name} ${number}`;

        // growpart exits 1 both when the partition already fills the disk and when it cannot grow it.
        if (result.exitCode !== 0 && !result.all.includes('NOCHANGE')) throw new Error(`growpart failed for ${device.name}: ${result.all}`);
        logger.info(result.all.trim());
    } else if (device.type === 'lvm') {
        for (const parent of device.children ?? []) await run`pvresize ${parent.name}`;
        const volumeGroup = (await execaParsed`lvs --noheadings --options vg_name ${device.name}`).stdout.trim();
        const freeExtents = (await execaParsed`vgs --noheadings --options vg_free_count ${volumeGroup}`).stdout.trim();

        // lvextend fails when there is nothing to add.
        if (freeExtents !== '0') await run`lvextend --extents +100%FREE ${device.name}`;
    } else {
        throw new Error(`${device.name} is a ${device.type} device, which this script does not grow; grow it by hand.`);
    }
}

/** The mount on top when several are stacked on the mount point: findmnt lists that one last. */
async function readMount(columns: string) {
    // --nofsroot: without it Btrfs appends the subvolume to the source.
    const { stdout } = await execaParsed`findmnt --bytes --noheadings --nofsroot --output ${columns} ${mountPoint}`;
    const lines = stdout.split('\n');

    return lines.at(-1)!.trim().split(/\s+/);
}

async function readSize() {
    return Number((await readMount('SIZE'))[0]);
}

assertRoot();
const [source, fsType] = await readMount('SOURCE,FSTYPE');
if (!source?.startsWith('/dev/')) throw new Error(`${mountPoint} is on ${source} (${fsType}), not on a block device.`);
const growExtFilesystem = () => run`resize2fs ${source}`;
const growFilesystem = {
    btrfs: () => run`btrfs filesystem resize max ${mountPoint}`,
    ext2: growExtFilesystem,
    ext3: growExtFilesystem,
    ext4: growExtFilesystem,
    xfs: () => run`xfs_growfs ${mountPoint}`,
}[fsType!];

// Before anything is grown, so that an unsupported file system does not leave a larger volume under it.
if (!growFilesystem) throw new Error(`${mountPoint} is ${fsType}, which this script does not grow; grow it by hand.`);

const sizeBefore = await readSize();
const { stdout: devicesJson } = await execaParsed`lsblk --inverse --json --output NAME,KNAME,TYPE --paths ${source}`;
const { blockdevices } = JSON.parse(devicesJson) as { blockdevices: BlockDevice[] };

await growDevice(blockdevices[0]!);
await growFilesystem();
const sizeAfter = await readSize();
if (sizeAfter === sizeBefore) logger.info(`${mountPoint} already uses all of its disk: ${formatSize(sizeAfter)}.`);
else logger.success(`${mountPoint} grew from ${formatSize(sizeBefore)} to ${formatSize(sizeAfter)}.`);
