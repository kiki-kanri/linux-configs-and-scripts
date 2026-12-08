// Usage: sudo scripts/kit/run.sh scripts/system/prune-cloud-image.ts

import { Command } from '@commander-js/extra-typings';
import {
    execaParsed,
    run,
} from '@kikiutils/scripts-kit/exec';
import {
    isPackageOwnedPath,
    listInstalledPackages,
} from '@kikiutils/scripts-kit/linux/dpkg';
import { logger } from '@kikiutils/scripts-kit/logger';
import { confirmUnlessYes } from '@kikiutils/scripts-kit/prompt';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

import { selectPurgeable } from '../libs/packages';

interface VendorPrune {
    packages: string[];
    /** Removed recursively. */
    paths: string[];
    snaps: string[];
    /** Run before anything else is removed, as they stop the agents and drop the cron and boot hooks pointing at them. */
    uninstallers: string[];
    /** Disabled; their files removed unless a package owns them. */
    units: string[];
}

// Packages the bootstrap's own steps remove (open-vm-tools, the reporting ones) are left to them.
const genericPackages = [
    'apport',
    'apport-core-dump-handler',
    'bolt',
    'byobu',
    'fwupd',
    'fwupd-signed',
    // It reserves memory for a crash kernel at every boot.
    'kdump-tools',
    'landscape-common',
    'lxd-agent-loader',
    'lxd-installer',
    'modemmanager',
    'packagekit',
    'packagekit-tools',
    'smartmontools',
    // Most of the above are dependencies of these two. On a server do-release-upgrade needs only ubuntu-minimal; without them, an upgrade does not install what the new release adds to the server set.
    'ubuntu-server',
    'ubuntu-server-minimal',
    'watchdog',
];

// Purged only while nothing is built on them.
const storagePackages = [
    'lvm2',
    'mdadm',
    'multipath-tools',
    'open-iscsi',
];

// Keyed by the DMI system vendor. The agents that give the provider's console a root shell or command channel (SSM, TAT, OS Config, YunJing) go; the ones the console's SSH key management, routes and disk naming need stay: google-guest-agent and google-compute-engine.
const vendors: Record<string, VendorPrune> = {
    'Amazon EC2': {
        packages: [
            'ec2-hibinit-agent',
            'ec2-instance-connect',
            'hibagent',
        ],
        paths: [],
        snaps: ['amazon-ssm-agent'],
        uninstallers: [],
        units: [],
    },
    'Google': {
        packages: [
            'google-cloud-cli',
            'google-cloud-sdk',
            'google-osconfig-agent',
        ],
        paths: [],
        snaps: [
            'google-cloud-cli',
            'google-cloud-sdk',
        ],
        uninstallers: [],
        units: [],
    },
    'Tencent Cloud': {
        packages: ['qcloud-python'],
        // 80-max-sectors-blk.rules stays: it only sizes VirtIO disk requests for the cloud disk backend.
        paths: [
            '/etc/udev/rules.d/80-qcloud-nic.rules',
            '/qcloud_init',
            '/usr/local/qcloud',
        ],
        snaps: [],
        uninstallers: [
            '/usr/local/qcloud/monitor/barad/admin/uninstall.sh',
            '/usr/local/qcloud/stargate/admin/uninstall.sh',
            '/usr/local/qcloud/tat_agent/install/pkg/uninstall.sh',
            '/usr/local/qcloud/YunJing/uninst.sh',
        ],
        units: [
            'nv_gpu_shutdown_pm.service',
            // Stopped here too in case its uninstaller is missing or fails, as its files are removed regardless.
            'tat_agent.service',
        ],
    },
    'Vultr': {
        packages: [],
        paths: [
            '/opt/vultr',
            '/var/lib/vultr',
        ],
        snaps: ['hwctl'],
        uninstallers: [],
        // Shows the cloud-init log on tty4.
        units: ['cloud-init-log-reader.service'],
    },
};

const cloudInitDisabledPath = new Path('/etc/cloud/cloud-init.disabled');
const rcLocalPath = new Path('/etc/rc.local');

new Command().description('Strips what a cloud provider\'s image ships beyond the system: unused server packages, the provider\'s management agents and snaps, the leftovers of the first boot, and every log and cache so far. cloud-init and snapd stay installed; cloud-init is turned off from the next boot. Meant for a new machine, once, before the bootstrap: it clears the logs and cannot be undone, so it asks three times and has no --yes.').parse();

async function existingPaths(paths: string[]) {
    const existing: Path[] = [];
    for (const path of paths.map((path) => new Path(path))) if (await path.exists()) existing.push(path);
    return existing;
}

/** Name and Notes columns; `snap list` needs snapd running. */
async function listSnaps() {
    if (!Bun.which('snap')) return [];
    const { exitCode, stdout } = await execaParsed({ reject: false })`snap list`;
    if (exitCode !== 0) {
        logger.warn('snap list failed; snaps are left alone.');
        return [];
    }

    return stdout.split('\n').slice(1).filter(Boolean).map((line) => {
        const columns = line.split(/\s+/);
        return {
            name: columns[0]!,
            notes: columns.at(-1)!,
        };
    });
}

async function storageInUse() {
    const types = (await execaParsed`lsblk --raw --noheadings --output TYPE`).stdout.split('\n');
    if (types.some((type) => /^(?:crypt|lvm|mpath|raid\d+)$/.test(type))) return true;
    const iscsiSessionsDir = new Path('/sys/class/iscsi_session');
    return await iscsiSessionsDir.exists() && (await iscsiSessionsDir.readdir()).length > 0;
}

/** Without the lines naming qcloud; null when only comments and exit 0 would be left, as the file then does nothing. */
async function strippedRcLocal() {
    if (!await rcLocalPath.exists()) return;
    const content = await rcLocalPath.readFile('utf8');
    const stripped = content.split('\n').filter((line) => !line.includes('qcloud')).join('\n');
    if (stripped === content) return;
    if (stripped.split('\n').every((line) => /^(?:#.*|exit 0)?$/.test(line.trim()))) return null;
    // A qcloud line opening a block would leave the rest of it unbalanced.
    if (
        (await execa({
            input: stripped,
            reject: false,
        })`bash -n`).exitCode !== 0
    ) throw new Error('/etc/rc.local would not parse without its qcloud lines; remove them by hand, then rerun.');

    return stripped;
}

async function vendorUnits(units: string[]) {
    const found: Array<{
        fragment: Path;
        unit: string;
    }> = [];

    for (const unit of units) {
        const fragment = (await execaParsed`systemctl show --property=FragmentPath --value ${unit}`).stdout;
        if (fragment) {
            found.push({
                fragment: new Path(fragment),
                unit,
            });
        }
    }

    return found;
}

assertRoot();
if (!process.stdin.isTTY) throw new Error('A terminal is required to confirm; run it from an interactive shell.');

// Until the first boot's provisioning finishes, it may still install packages and write logs.
if (Bun.which('cloud-init') && !await cloudInitDisabledPath.exists()) {
    logger.info('Waiting for cloud-init to finish the first boot...');
    await execa({ reject: false })`cloud-init status --wait`;
}

const dmiDir = new Path('/sys/class/dmi/id');
// Xen-based EC2 instance types report Xen, with an Amazon BIOS.
const vendorName = (await dmiDir.join('bios_version').readFileIfExists('utf8'))?.includes('amazon') ? 'Amazon EC2' : (await dmiDir.join('sys_vendor').readFileIfExists('utf8'))?.trim() ?? '';
const vendor = vendors[vendorName];
const installed = await listInstalledPackages();
const purgeCandidates = [
    ...genericPackages,
    ...vendor?.packages ?? [],
];

if (await storageInUse()) logger.warn('LVM, RAID, dm-crypt, multipath or iSCSI is in use; the storage tools are kept.');
else purgeCandidates.push(...storagePackages);

if ((await execaParsed({ reject: false })`findmnt --raw --noheadings --types xfs`).exitCode !== 0) purgeCandidates.push('xfsprogs');

const packages = await selectPurgeable(purgeCandidates, installed);
// What apt would remove beyond them: their unused dependencies, and whatever was unused already.
const purged = packages.length > 0 ? [...(await execaParsed`apt-get -s purge --autoremove ${packages}`).stdout.matchAll(/^Purg (\S+)/gm)].map((match) => match[1]!) : [];
const snaps = await listSnaps();
const removedSnaps = snaps.filter((snap) => vendor?.snaps.includes(snap.name)).map((snap) => snap.name);
const keptApps = snaps.filter((snap) => !removedSnaps.includes(snap.name) && !snap.notes.includes('base') && !snap.notes.includes('snapd'));
// Removing a base another snap runs on fails, so they go only when no app is left.
const removedBases = keptApps.length === 0 ? snaps.filter((snap) => snap.notes.includes('base')).map((snap) => snap.name) : [];
const uninstallers = await existingPaths(vendor?.uninstallers ?? []);
const units = await vendorUnits(vendor?.units ?? []);
const paths = await existingPaths(vendor?.paths ?? []);
const rcLocal = vendorName === 'Tencent Cloud' ? await strippedRcLocal() : undefined;
const disableCloudInit = installed.has('cloud-init') && !await cloudInitDisabledPath.exists();

logger.info(`Platform: ${vendor ? vendorName : `unknown (${vendorName || 'no DMI vendor'}); only the steps common to every image run`}.`);
const plan = [
    `Run the vendor uninstallers: ${uninstallers.map((path) => path.value).join(', ')}`,
    `Disable and remove the units: ${units.map(({ unit }) => unit).join(', ')}`,
    `Remove the snaps: ${[
        ...removedSnaps,
        ...removedBases,
    ].join(', ')}`,
    `Purge the packages with what no longer needs them: ${purged.join(', ')}`,
    `Remove: ${paths.map((path) => path.value).join(', ')}`,
].filter((line) => !line.endsWith(': '));

if (rcLocal !== undefined) plan.push(rcLocal === null ? 'Remove /etc/rc.local, which only starts qcloud agents' : 'Remove the qcloud lines from /etc/rc.local');
if (disableCloudInit) plan.push('Turn cloud-init off from the next boot and remove its logs; its instance state stays, so it can be turned back on');
plan.push('Clear every log under /var/log and the journal, the APT cache, crash dumps and expired temporary files');
for (const line of plan) logger.info(`- ${line}`);

for (const question of [
    'Prune this machine as listed above?',
    'The logs cannot be restored afterwards. Continue?',
    'Is there a snapshot to roll back to, and console access should SSH stop working?',
]) {
    if (!await confirmUnlessYes(undefined, question, false)) throw new Error('Cancelled; nothing changed.');
}

for (const path of uninstallers) {
    logger.info(`Running ${path.value}...`);
    // Some are ELF binaries and some scripts; the kernel runs either once it is executable.
    await path.chmod(0o755);
    const { exitCode } = await execa({
        reject: false,
        stdio: 'inherit',
    })`${path.value}`;

    if (exitCode !== 0) logger.warn(`${path.value} exited with ${exitCode}; its files are removed below regardless.`);
}

for (const { fragment, unit } of units) {
    // Its uninstaller may have removed it already.
    if (!await fragment.exists()) continue;
    logger.info(`Removing ${unit}...`);
    await run`systemctl disable --now ${unit}`;
    if (!await isPackageOwnedPath(fragment.value)) await fragment.rm();
}

for (const snap of [
    ...removedSnaps,
    ...removedBases,
]) {
    logger.info(`Removing the ${snap} snap...`);
    await run`snap remove --purge ${snap}`;
}

if (packages.length > 0) {
    logger.info(`Purging ${purged.join(', ')}...`);
    await run`apt-get purge --autoremove -y ${packages}`;
}

for (const path of paths) {
    logger.info(`Removing ${path.value}...`);
    await path.rm({
        force: true,
        recursive: true,
    });
}

if (rcLocal === null) await rcLocalPath.rm();
else if (rcLocal !== undefined) await rcLocalPath.replaceFile(rcLocal);

if (disableCloudInit) {
    logger.info('Turning cloud-init off...');
    await cloudInitDisabledPath.replaceFile('', 0o644);
    for (const name of await new Path('/var/log').readdir()) if (name.startsWith('cloud-init')) await new Path('/var/log', name).rm({ force: true });
}

await run`systemctl daemon-reload`;

logger.info('Clearing the logs and caches...');
// Rotated copies go; the logs still written to are emptied in place, keeping their owner, mode and the handles open on them.
for await (const file of new Bun.Glob('**').scan({
    absolute: true,
    cwd: '/var/log',
    dot: true,
})) {
    if (file.startsWith('/var/log/journal/')) continue;
    if (/\.(?:\d+|gz|old|xz|zst)$/.test(file)) await new Path(file).rm({ force: true });
    else await new Path(file).truncate(0);
}

await run`journalctl --rotate`;
await run`journalctl --vacuum-time=1s`;
await run`apt-get clean`;
for (const dir of await existingPaths([
    '/var/crash',
    '/var/lib/systemd/coredump',
])) {
    for (const name of await dir.readdir()) {
        await dir.join(name).rm({
            force: true,
            recursive: true,
        });
    }
}

await run`systemd-tmpfiles --clean`;
logger.success('Pruned; run the bootstrap next.');
