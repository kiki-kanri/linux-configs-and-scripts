// Usage: sudo scripts/kit/run.sh scripts/system/expand-disk-space.ts [mount-point]

import { Command } from '@commander-js/extra-typings';
import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

import { isPackageInstalled } from '../libs/dpkg';
import {
    execaParsed,
    run,
} from '../libs/exec';
import { assertRoot } from '../libs/system';

/** A device as `lsblk --inverse` lists it: `children` are the devices it sits on. */
interface BlockDevice {
    children?: BlockDevice[];
    kname: string;
    name: string;
    type: string;
}

const program = new Command()
    .description('Grows a mounted filesystem into the space its disk gained, for a virtual machine or cloud instance whose disk was enlarged: the partition, the LVM physical and logical volume, then the filesystem, whichever of them the mount point sits on. Works while mounted; ext2/3/4, XFS and Btrfs. Nothing changes when there is no new space.')
    .argument('[mount-point]', 'the filesystem to grow', '/')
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
        if (!await isPackageInstalled('cloud-guest-utils')) await run`apt-get install -y cloud-guest-utils`;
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
        const volumeGroup = await readOutput(
            'lvs',
            [
                '--noheadings',
                '--options',
                'vg_name',
                device.name,
            ],
        );

        const freeExtents = await readOutput(
            'vgs',
            [
                '--noheadings',
                '--options',
                'vg_free_count',
                volumeGroup,
            ],
        );

        // lvextend fails when there is nothing to add.
        if (freeExtents !== '0') await run`lvextend --extents +100%FREE ${device.name}`;
    } else {
        throw new Error(`${device.name} is a ${device.type} device, which this script does not grow.`);
    }
}

/** The mount on top when several are stacked on the mount point: findmnt lists that one last. */
async function readMount(columns: string) {
    const lines = (await readOutput(
        'findmnt',
        [
            '--bytes',
            '--noheadings',
            '--nofsroot',
            '--output',
            columns,
            mountPoint,
        ],
    )).split('\n');

    return lines.at(-1)!.trim().split(/\s+/);
}

async function readOutput(command: string, args: string[]) {
    return (await execaParsed(command, args)).stdout.trim();
}

async function readSize() {
    return Number((await readMount('SIZE'))[0]);
}

assertRoot();
// Without the subvolume Btrfs appends to the source.
const [source, fsType] = await readMount('SOURCE,FSTYPE');
if (!source?.startsWith('/dev/')) throw new Error(`${mountPoint} is on ${source} (${fsType}), not on a block device.`);
// Before anything is grown, so that an unsupported filesystem does not leave a larger volume under it.
const growFilesystem = {
    btrfs: () => run`btrfs filesystem resize max ${mountPoint}`,
    ext2: () => run`resize2fs ${source}`,
    ext3: () => run`resize2fs ${source}`,
    ext4: () => run`resize2fs ${source}`,
    xfs: () => run`xfs_growfs ${mountPoint}`,
}[fsType!];

if (!growFilesystem) throw new Error(`${mountPoint} is ${fsType}, which this script does not grow.`);

const sizeBefore = await readSize();
const { blockdevices } = JSON.parse(await readOutput(
    'lsblk',
    [
        '--inverse',
        '--json',
        '--output',
        'NAME,KNAME,TYPE',
        '--paths',
        source,
    ],
)) as { blockdevices: BlockDevice[] };

await growDevice(blockdevices[0]!);
await growFilesystem();
const sizeAfter = await readSize();
if (sizeAfter === sizeBefore) logger.info(`${mountPoint} already uses all of its disk: ${formatSize(sizeAfter)}.`);
else logger.success(`${mountPoint} grew from ${formatSize(sizeBefore)} to ${formatSize(sizeAfter)}.`);
