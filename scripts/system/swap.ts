// Usage: sudo scripts/kit/run.sh scripts/system/swap.ts [--size <size> | --disable] [--yes]

import { Command } from '@commander-js/extra-typings';
import {
    run,
    runParsed,
} from '@kikiutils/scripts-kit/exec';
import { updateTextFile } from '@kikiutils/scripts-kit/files';
import {
    listInstalledPackages,
    purgePackages,
} from '@kikiutils/scripts-kit/linux/apt';
import { isContainer } from '@kikiutils/scripts-kit/linux/os';
import {
    getUnitProperty,
    isUnitEnabled,
    listUnits,
} from '@kikiutils/scripts-kit/linux/systemd';
import { logger } from '@kikiutils/scripts-kit/logger';
import {
    assertConfirmed,
    assertInteractive,
    resolveValue,
} from '@kikiutils/scripts-kit/prompt';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';
import { clamp } from 'es-toolkit';
import { execa } from 'execa';

const mib = 2 ** 20;
const gib = 2 ** 30;
const minSize = 512 * mib;
const maxSize = 8 * gib;
const fstabPath = new Path('/etc/fstab');
const swapFilePath = new Path('/swapfile');
const swapUnit = 'swapfile.swap';
const swapUnitPath = new Path('/etc/systemd/system', swapUnit);
const systemUnitsDir = new Path('/etc/systemd/system');
// Each sets up swap of its own at boot: zram devices, a swap file of its choosing, or files grown on demand.
const swapPackages = [
    'dphys-swapfile',
    'swapspace',
    'systemd-zram-generator',
    'zram-config',
    'zram-tools',
];

// The ones Linux can swap to a file on. ZFS cannot, as on a Proxmox VE host installed on ZFS.
const swapFileSystems = [
    'btrfs',
    'ext4',
    'xfs',
];

const program = new Command()
    .description(`Makes ${swapFilePath.value} the only swap, of the size given (512M to 8G), or removes all swap with --disable. Whatever else provides swap goes first: swap files in /etc/fstab or in swap units, zram, dphys-swapfile and swapspace. Swap on a partition, logical volume or other block device is left alone and stops the script, as removing it takes repartitioning. The zswap that compresses swapped pages in memory is set up by scripts/tuning/memory.ts.`)
    .option('--disable', 'remove all swap instead of setting its size')
    .option('--size <size>', 'the swap file size, such as 512M or 2G; asked for on a terminal')
    .option('-y, --yes', 'replace or remove the existing swap without asking')
    .parse();

const options = program.opts();

function formatSize(bytes: number) {
    return bytes % gib === 0 ? `${bytes / gib}G` : `${Math.round(bytes / mib)}M`;
}

/** A device path, or a UUID=, LABEL= or similar tag, as opposed to a file. Swap on zram counts as neither: it is pruned. */
function isBlockDevice(spec: string) {
    return !spec.startsWith('/dev/zram') && (spec.startsWith('/dev/') || !spec.startsWith('/'));
}

/** Whole MiB, as dd writes them. */
function parseSizeBytes(value: string) {
    const match = /^(\d+)([GM])$/i.exec(value.trim());
    if (!match) return;
    return Number(match[1]) * (match[2]!.toUpperCase() === 'G' ? gib : mib);
}

async function readActiveSwaps() {
    // --raw escapes the spaces a path may have as \x20.
    const { stdout } = await runParsed`swapon --show=NAME,TYPE,USED --bytes --noheadings --raw`;
    return stdout.split('\n').filter(Boolean).map((line) => {
        const [
            name,
            type,
            used,
        ] = line.split(' ');

        return {
            name: name!.replaceAll('\\x20', ' '),
            type: type!,
            used: Number(used),
        };
    });
}

async function readMemInfoBytes(field: string) {
    const match = new RegExp(`^${field}:\\s+(\\d+) kB$`, 'm').exec(await new Path('/proc/meminfo').readFile('utf8'));
    return Number(match![1]) * 1024;
}

/** The swap units an administrator or a tool put in /etc/systemd/system besides this script's, with the file or device each swaps to. */
async function readOtherSwapUnits() {
    const units: Array<{ path: Path; what: string }> = [];
    for (const name of await systemUnitsDir.readdir()) {
        if (!name.endsWith('.swap') || name === swapUnit) continue;
        const path = systemUnitsDir.join(name);
        const what = /^What\s*=(.+)$/m.exec(await path.readFile('utf8'))?.[1]?.trim();
        if (what) {
            units.push({
                path,
                what,
            });
        }
    }

    return units;
}

/** What every swap unit systemd has loaded swaps to, active or not: those from /etc/fstab, from unit files anywhere, and from the swap partitions systemd-gpt-auto-generator finds. */
async function readSwapUnitTargets() {
    const targets: string[] = [];
    for (const { name } of await listUnits({
        all: true,
        type: 'swap',
    })) targets.push(await getUnitProperty(name, 'What'));

    return targets;
}

function validateSize(value: string) {
    const size = parseSizeBytes(value);
    if (size === undefined) return 'Give a whole number of megabytes or gigabytes, such as 512M or 2G.';
    if (size < minSize || size > maxSize) return 'The size must be from 512M to 8G.';
}

if (options.disable && options.size) throw new Error('Pass either --size or --disable, not both.');
const sizeError = options.size ? validateSize(options.size) : undefined;
if (sizeError) throw new Error(`--size: ${sizeError}`);

assertRoot();
if (await isContainer()) throw new Error('This is a container, whose swap its host sets; change it on the host, such as with pct set --swap on Proxmox VE.');

const installed = await listInstalledPackages();
const packages = swapPackages.filter((name) => installed.has(name));
const activeSwaps = await readActiveSwaps();
const fstab = await fstabPath.readFile('utf8');
const fstabSwapLines = fstab.split('\n').filter((line) => !line.trimStart().startsWith('#') && line.trim().split(/\s+/)[2] === 'swap');
const fstabSwaps = fstabSwapLines.map((line) => line.trim().split(/\s+/)[0]!);
const otherUnits = await readOtherSwapUnits();

const blockDevices = [
    ...new Set([
        ...activeSwaps.filter(({ name, type }) => type === 'partition' && isBlockDevice(name)).map(({ name }) => name),
        ...(await readSwapUnitTargets()).filter((what) => isBlockDevice(what)),
        // Also those systemd has not loaded, such as a noauto line or a disabled unit, which the cleanup below would otherwise remove.
        ...fstabSwaps.filter((spec) => isBlockDevice(spec)),
        ...otherUnits.map(({ what }) => what).filter((what) => isBlockDevice(what)),
    ]),
];

if (blockDevices.length > 0) {
    throw new Error(`Swap is on block devices: ${blockDevices.join(', ')}. Turn it off and remove what sets it up (its line in ${fstabPath.value}, its swap unit, or the partition's swap type for systemd-gpt-auto-generator), then run this again. Its space stays with the partition or volume, such as pve/swap on a Proxmox VE host, until you remove that.`);
}

// The paths of every swap file, wherever it is set up; zram devices are released instead.
const swapFiles = [
    ...new Set([
        ...activeSwaps.filter(({ type }) => type === 'file').map(({ name }) => name),
        ...fstabSwaps.filter((spec) => !spec.startsWith('/dev/')),
        ...otherUnits.filter(({ what }) => !what.startsWith('/dev/')).map(({ what }) => what),
        // Even when nothing uses it, as it is about to be replaced.
        ...await swapFilePath.exists() ? [swapFilePath.value] : [],
    ]),
];

// The file's size: swapon reports a page less, the one the swap header takes.
const swapFileSize = activeSwaps.some(({ name }) => name === swapFilePath.value) ? (await swapFilePath.stat()).size : undefined;
const totalMemory = await readMemInfoBytes('MemTotal');
const size = options.disable
    ? undefined
    : parseSizeBytes(await resolveValue({
        // Half the memory, kept from 1G to 4G so a small cloud disk is not filled with swap.
        default: formatSize(Math.round(clamp(totalMemory / 2, gib, 4 * gib) / (256 * mib)) * 256 * mib),
        message: 'Swap file size (512M to 8G)',
        validate: validateSize,
        value: options.size,
    }))!;

const onlySwapFile = packages.length === 0 && fstabSwapLines.length === 0 && otherUnits.length === 0 && activeSwaps.every(({ name }) => name === swapFilePath.value);
if (onlySwapFile && (size === undefined ? activeSwaps.length === 0 && swapFiles.length === 0 : swapFileSize === size && await isUnitEnabled(swapUnit))) {
    logger.success(size === undefined ? 'There is no swap.' : `${swapFilePath.value} is already the only swap, at ${formatSize(size)}.`);
} else {
    // Turning swap off brings what it holds back into memory.
    const swapUsed = activeSwaps.reduce((total, { used }) => total + used, 0);
    const availableMemory = await readMemInfoBytes('MemAvailable');
    if (swapUsed > availableMemory) throw new Error(`Swap holds ${formatSize(swapUsed)} but only ${formatSize(availableMemory)} of memory is available to take it back; stop some services, then run this again.`);

    const fileSystem = (await runParsed`findmnt --noheadings --output FSTYPE --target ${swapFilePath.parent.value}`).stdout.trim();
    if (size !== undefined) {
        if (!swapFileSystems.includes(fileSystem)) throw new Error(`${swapFilePath.parent.value} is on ${fileSystem}, which cannot hold a swap file; this script supports ${swapFileSystems.join(', ')}.`);
        const available = Number((await runParsed`df --output=avail --block-size=1 ${swapFilePath.parent.value}`).stdout.split('\n')[1]) + (swapFileSize ?? 0);
        if (available < size + gib) throw new Error(`${swapFilePath.parent.value} has ${formatSize(available)} free, not enough for ${formatSize(size)} of swap with a gigabyte to spare.`);
    }

    const removals = [
        packages.length > 0 && `Purge ${packages.join(', ')}`,
        activeSwaps.length > 0 && `Turn off ${activeSwaps.map(({ name }) => name).join(', ')}`,
        fstabSwapLines.length > 0 && `Remove the swap lines from ${fstabPath.value}: ${fstabSwaps.join(', ')}`,
        otherUnits.length > 0 && `Remove the swap units: ${otherUnits.map(({ path }) => path.value).join(', ')}`,
        swapFiles.length > 0 && `Delete the swap files: ${swapFiles.join(', ')}`,
    ].filter(Boolean);

    if (removals.length > 0) {
        for (const line of removals) logger.info(`- ${line}`);
        assertInteractive('pass --yes to replace the existing swap', options.yes);
        await assertConfirmed({
            default: false,
            message: size === undefined ? 'Remove all swap as listed above?' : `Remove the swap as listed above and create a ${formatSize(size)} swap file?`,
            yes: options.yes,
        });
    }

    // Their own services release the zram devices and the swap files they made.
    if (packages.length > 0) await purgePackages(packages);
    for (const { name } of await readActiveSwaps()) {
        logger.info(`Turning off ${name}...`);
        await run`swapoff ${name}`;
        if (name.startsWith('/dev/zram')) await execa({ reject: false })`zramctl --reset ${name}`;
    }

    // Read again, so a mount added while the script waited for an answer is kept.
    if (fstabSwapLines.length > 0) await updateTextFile(fstabPath, (text) => text.split('\n').filter((line) => !fstabSwapLines.includes(line)).join('\n'));
    for (const { path } of otherUnits) {
        await execa({ reject: false })`systemctl disable ${path.basename()}`;
        await path.rm();
    }

    if (await swapUnitPath.exists()) {
        await run`systemctl disable ${swapUnit}`;
        await swapUnitPath.rm();
    }

    for (const file of swapFiles) await new Path(file).rm({ force: true });
    await run`systemctl daemon-reload`;

    if (size === undefined) {
        logger.success('All swap is removed.');
    } else {
        logger.info(`Creating a ${formatSize(size)} swap file at ${swapFilePath.value}...`);
        await swapFilePath.replaceFile('', 0o600);
        // A Btrfs swap file must not be copy-on-write, which can only be turned off while it is empty.
        if (fileSystem === 'btrfs') await run`chattr +C ${swapFilePath.value}`;
        // Written out rather than preallocated: a swap file must have no holes, and only some file systems accept fallocate's extents for swap.
        await run`dd if=/dev/zero of=${swapFilePath.value} bs=1M count=${size / mib} status=progress`;
        await run`mkswap ${swapFilePath.value}`;
        await swapUnitPath.replaceFile(`[Unit]\nDescription=Swap file set up by scripts/system/swap.ts\n\n[Swap]\nWhat=${swapFilePath.value}\n\n[Install]\nWantedBy=swap.target\n`, 0o644);
        await run`systemctl daemon-reload`;
        await run`systemctl enable --now ${swapUnit}`;
        logger.success(`${swapFilePath.value} is the only swap, at ${formatSize(size)}.`);
    }
}
