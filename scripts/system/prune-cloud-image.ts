// Usage: sudo scripts/kit/run.sh scripts/system/prune-cloud-image.ts

import { Command } from '@commander-js/extra-typings';
import {
    execaParsed,
    run,
    runScript,
} from '@kikiutils/scripts-kit/exec';
import { selectPurgeable } from '@kikiutils/scripts-kit/linux/apt';
import {
    isPackageOwnedPath,
    listInstalledPackages,
} from '@kikiutils/scripts-kit/linux/dpkg';
import {
    listLoginUsers,
    listPasswdEntries,
} from '@kikiutils/scripts-kit/linux/users';
import { logger } from '@kikiutils/scripts-kit/logger';
import { confirmUnlessYes } from '@kikiutils/scripts-kit/prompt';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

interface VendorPrune {
    /** Removed from every login user's home. */
    homeFiles?: string[];
    packages?: string[];
    /** Removed recursively once what runs from them is stopped; of a directory a package has files in, only the entries no package owns. */
    paths?: string[];
    snaps?: string[];
    /** Run before anything else is removed, as they stop the agents and drop the cron and boot hooks pointing at them. */
    uninstallers?: string[];
    /** Disabled; their files removed unless a package owns them. */
    units?: string[];
    /** Default accounts the image creates; removed with their home directories. */
    users?: string[];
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
        // The SSM agent's registration and logs, which its snap leaves behind.
        paths: [
            '/var/lib/amazon',
            '/var/log/amazon',
        ],
        snaps: ['amazon-ssm-agent'],
    },
    'Google': {
        packages: [
            'google-cloud-cli',
            'google-cloud-sdk',
            'google-osconfig-agent',
        ],
        snaps: [
            'google-cloud-cli',
            'google-cloud-sdk',
        ],
    },
    'Tencent Cloud': {
        // Point npm, which Bun follows too, and pip at the provider's mirrors, pip over plain HTTP.
        homeFiles: [
            '.npmrc',
            '.pip',
            '.pydistutils.cfg',
        ],
        packages: ['qcloud-python'],
        // 80-max-sectors-blk.rules stays: it only sizes VirtIO disk requests for the cloud disk backend.
        paths: [
            // Sets GOPROXY to the provider's mirror, as the homeFiles do for npm and pip.
            '/etc/profile.d/go_conf.sh',
            '/etc/udev/rules.d/80-qcloud-nic.rules',
            // Made empty by the first boot's setup, for containerd that is not installed.
            '/opt/containerd',
            '/qcloud_init',
            '/usr/local/bin/tat_agent',
            '/usr/local/qcloud',
        ],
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
        paths: [
            '/opt/vultr',
            '/var/lib/vultr',
        ],
        snaps: ['hwctl'],
        // Shows the cloud-init log on tty4.
        units: ['cloud-init-log-reader.service'],
        // In sudo with a locked password and no keys; the bootstrap adds the accounts used.
        users: ['linuxuser'],
    },
};

const cloudInitDisabledPath = new Path('/etc/cloud/cloud-init.disabled');
const distributionSourcesPaths = [
    new Path('/etc/apt/sources.list.d/debian.sources'),
    new Path('/etc/apt/sources.list.d/ubuntu.sources'),
];

const rcLocalPath = new Path('/etc/rc.local');

new Command().description('Strips what a cloud provider\'s image ships beyond the system: unused server packages, the provider\'s management agents and snaps, the leftovers of the first boot, and every log and cache so far; security updates are taken from the distribution rather than the provider\'s mirror. cloud-init and snapd stay installed; cloud-init is turned off from the next boot. Meant for a new machine, once, before the bootstrap: it clears the logs and cannot be undone, so it asks three times and has no --yes.').parse();

/** Its contents, except the names in `kept`. */
async function emptyDirectory(dir: Path, kept: string[] = []) {
    if (!await dir.exists()) return;
    for (const name of await dir.readdir()) if (!kept.includes(name)) await dir.join(name).remove();
}

async function existingPaths(paths: string[]) {
    const existing: Path[] = [];
    for (const path of paths.map((path) => new Path(path))) if (await path.exists()) existing.push(path);
    return existing;
}

/** Every revision, with the Name, Rev and Notes columns; `snap list` needs snapd running. */
async function listSnaps() {
    if (!Bun.which('snap')) return [];
    // Without the list, a vendor snap would stay while the state it leaves behind is removed.
    const { stdout } = await execaParsed`snap list --all`;
    return stdout.split('\n').slice(1).filter(Boolean).map((line) => {
        const columns = line.split(/\s+/);
        return {
            disabled: columns.at(-1)!.split(',').includes('disabled'),
            name: columns[0]!,
            notes: columns.at(-1)!,
            revision: columns[2]!,
        };
    });
}

/** The distribution's deb822 sources with a provider's mirror for the security suite replaced by the distribution's security archive, which is where its fixes are published first; a mirror may lag behind it, and APT cannot tell a stale one from a current one. The other suites keep the image's mirror, usually the fastest from inside the provider's network, and any URI under ubuntu.com or debian.org stays. */
async function officialSecuritySources() {
    const architecture = (await execaParsed`dpkg --print-architecture`).stdout;
    // Ubuntu publishes the other architectures, security suite included, only on its ports archive.
    const ubuntuSecurityUri = [
        'amd64',
        'i386',
    ].includes(architecture)
        ? 'http://security.ubuntu.com/ubuntu'
        : 'http://ports.ubuntu.com/ubuntu-ports';

    const changed: Array<{ content: string; path: Path }> = [];
    for (const path of distributionSourcesPaths) {
        const content = await path.readFileIfExists('utf8');
        if (content === undefined) continue;
        const securityUri = path.value.endsWith('debian.sources') ? 'http://deb.debian.org/debian-security' : ubuntuSecurityUri;
        // The blank lines between the stanzas are kept as they are, so only a replaced URI changes the file.
        const rewritten = content.split(/(\n{2,})/).map((stanza, index) => {
            if (index % 2 === 1 || !/^Suites:.*-security\b/m.test(stanza)) return stanza;
            return stanza.replace(/^URIs:(.*)$/m, (line, current: string) => /^\s*https?:\/\/(?:[\w-]+\.)*(?:debian\.org|ubuntu\.com)\//.test(current) ? line : `URIs: ${securityUri}`);
        }).join('');

        if (rewritten !== content) {
            changed.push({
                content: rewritten,
                path,
            });
        }
    }

    return changed;
}

/** The existing ones, with a directory a package has files in narrowed to its entries no package owns: Tencent's cloud-init runs on the Python its qcloud-python installs under /usr/local/qcloud. */
async function removablePaths(paths: string[]) {
    const removable: Path[] = [];
    for (const path of await existingPaths(paths)) {
        if (!await isPackageOwnedPath(path.value)) removable.push(path);
        else if (await path.isDirectory()) for (const name of await path.readdir()) if (!await isPackageOwnedPath(path.join(name).value)) removable.push(path.join(name));
    }

    return removable;
}

// Not a recursive readdir: Bun's descends into symbolic links to directories, so truncating the logs could reach files outside the tree. Bun.Glob lists neither links nor what they point to.
function scanFiles(dir: string) {
    return new Bun.Glob('**').scan({
        absolute: true,
        cwd: dir,
        dot: true,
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
    const content = await rcLocalPath.readFileIfExists('utf8');
    if (content === undefined) return;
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
const vendor: Required<VendorPrune> = {
    homeFiles: [],
    packages: [],
    paths: [],
    snaps: [],
    uninstallers: [],
    units: [],
    users: [],
    ...vendors[vendorName],
};

const installed = await listInstalledPackages();
const purgeCandidates = [
    ...genericPackages,
    ...vendor.packages,
];

if (await storageInUse()) logger.warn('LVM, RAID, dm-crypt, multipath or iSCSI is in use; the storage tools are kept.');
else purgeCandidates.push(...storagePackages);

if ((await execaParsed({ reject: false })`findmnt --raw --noheadings --types xfs`).exitCode !== 0) purgeCandidates.push('xfsprogs');

const packages = await selectPurgeable(purgeCandidates, installed);
// What apt would remove beyond them: their unused dependencies, and whatever was unused already.
const purged = packages.length > 0 ? [...(await execaParsed`apt-get -s purge --autoremove ${packages}`).stdout.matchAll(/^Purg (\S+)/gm)].map((match) => match[1]!) : [];
const allRevisions = await listSnaps();
const snaps = allRevisions.filter((snap) => !snap.disabled);
const removedSnaps = snaps.filter((snap) => vendor.snaps.includes(snap.name)).map((snap) => snap.name);
const keptApps = snaps.filter((snap) => !removedSnaps.includes(snap.name) && !snap.notes.includes('base') && !snap.notes.includes('snapd'));
// Removing a base another snap runs on fails, so they go only when no app is left.
const removedBases = keptApps.length === 0 ? snaps.filter((snap) => snap.notes.includes('base')).map((snap) => snap.name) : [];
const snapsToRemove = [
    ...removedSnaps,
    ...removedBases,
];

// The revisions a refresh left behind for rolling back, of the snaps that stay. A disabled snap with no active revision is not one: removing its only revision removes the snap.
const keptActive = snaps.map((snap) => snap.name).filter((name) => !snapsToRemove.includes(name));
const oldRevisions = allRevisions.filter((snap) => snap.disabled && keptActive.includes(snap.name));
const uninstallers = await existingPaths(vendor.uninstallers);
const units = await vendorUnits(vendor.units);
const homes = (await listLoginUsers()).map(({ home }) => home);
const paths = await removablePaths([
    ...vendor.paths,
    ...homes.flatMap((home) => vendor.homeFiles.map((name) => home.join(name).value)),
]);

const localUsers = new Set((await listPasswdEntries(true)).map(({ name }) => name));
const users = vendor.users.filter((user) => localUsers.has(user));
const rcLocal = vendorName === 'Tencent Cloud' ? await strippedRcLocal() : undefined;
const sources = await officialSecuritySources();
const disableCloudInit = installed.has('cloud-init') && !await cloudInitDisabledPath.exists();

logger.info(`Platform: ${vendorName in vendors ? vendorName : `unknown (${vendorName || 'no DMI vendor'}); only the steps common to every image run`}.`);
const plan = [
    `Run the vendor uninstallers: ${uninstallers.map((path) => path.value).join(', ')}`,
    `Disable the units, removing their files unless a package owns them: ${units.map(({ unit }) => unit).join(', ')}`,
    `Remove the snaps: ${snapsToRemove.join(', ')}`,
    `Remove the old snap revisions: ${oldRevisions.map(({ name, revision }) => `${name} ${revision}`).join(', ')}`,
    `Purge the packages with what no longer needs them: ${purged.join(', ')}`,
    `Stop what runs from and remove: ${paths.map((path) => path.value).join(', ')}`,
    `Remove the users with their home directories: ${users.join(', ')}`,
    `Take security updates from the distribution's security archive instead of the provider's mirror: ${sources.map(({ path }) => path.value).join(', ')}`,
].filter((line) => !line.endsWith(': '));

if (rcLocal !== undefined) plan.push(rcLocal === null ? 'Remove /etc/rc.local, which only starts qcloud agents' : 'Remove the qcloud lines from /etc/rc.local');
if (disableCloudInit) plan.push('Turn cloud-init off from the next boot and remove its logs; its instance state stays, so it can be turned back on');
plan.push('Clear every log under /var/log and the journal; the APT cache and package lists, /var/backups, the man cache, cached snaps, crash dumps and expired temporary files; superseded configuration files under /etc; and the caches and shell histories in the homes');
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

for (const snap of snapsToRemove) {
    logger.info(`Removing the ${snap} snap...`);
    await run`snap remove --purge ${snap}`;
}

for (const { name, revision } of oldRevisions) {
    logger.info(`Removing revision ${revision} of the ${name} snap...`);
    await run`snap remove --purge --revision=${revision} ${name}`;
}

if (packages.length > 0) {
    logger.info(`Purging ${purged.join(', ')}...`);
    await run`apt-get purge --autoremove -y ${packages}`;
    // The state, caches and logs they created at runtime, which dpkg does not own and so leaves behind.
    for (const name of purged) {
        for (const dir of [
            'cache',
            'lib',
            'log',
        ]) {
            const path = new Path('/var', dir, name);
            if (await path.exists() && !await isPackageOwnedPath(path.value)) await path.remove();
        }
    }
}

for (const path of paths) {
    logger.info(`Removing ${path.value}...`);
    // Scripts the first boot started from it and no uninstaller stops, such as Tencent's GPU driver helper, which waits for a file forever.
    await execa({ reject: false })`pkill --full ${`${path.value}/`}`;
    await path.remove();
}

for (const user of users) await runScript('system/remove-user.ts', user, '--yes');

for (const { content, path } of sources) await path.replaceFile(content);
if (rcLocal === null) await rcLocalPath.rm();
else if (rcLocal !== undefined) await rcLocalPath.replaceFile(rcLocal);

if (disableCloudInit) {
    logger.info('Turning cloud-init off...');
    await cloudInitDisabledPath.replaceFile('', 0o644);
}

await run`systemctl daemon-reload`;
// The removed units that had failed stay listed as failed until the next boot; the failures of units still installed are left to see.
const removedFailedUnits = (await execaParsed`systemctl list-units --failed --plain --no-legend`).stdout.split('\n').map((line) => line.split(/\s+/)).filter((columns) => columns[1] === 'not-found').map((columns) => columns[0]!);
if (removedFailedUnits.length > 0) await run`systemctl reset-failed ${removedFailedUnits}`;

logger.info('Clearing the logs and caches...');
// Rotated copies and cloud-init's logs, which nothing writes to any more, go; the rest are emptied in place, keeping their owner, mode and the handles open on them.
for await (const file of scanFiles('/var/log')) {
    if (file.startsWith('/var/log/journal/')) continue;
    if (/\.(?:\d+|gz|old|xz|zst)$/.test(file) || (disableCloudInit && file.startsWith('/var/log/cloud-init'))) await new Path(file).rm({ force: true });
    else await new Path(file).truncate(0);
}

await run`journalctl --rotate`;
await run`journalctl --vacuum-time=1s`;
await run`apt-get clean`;
// All regenerated: apt-get update fetches the package lists, which the bootstrap runs first, and dpkg-db-backup refills /var/backups daily.
for (const dir of [
    '/var/backups',
    '/var/cache/man',
    '/var/crash',
    '/var/lib/snapd/cache',
    '/var/lib/systemd/coredump',
]) {
    await emptyDirectory(new Path(dir));
}

// An apt-daily update still running holds the lock and downloads into partial; unlinking them would let the next apt-get update run beside it.
await emptyDirectory(
    new Path('/var/lib/apt/lists'),
    [
        'lock',
        'partial',
    ],
);

// Superseded configuration files that dpkg, ucf, debconf and the image installer keep beside the live ones.
for (const [dir, pattern] of [
    [
        '/etc',
        /\.(?:curtin\.(?:old|orig)|dpkg-(?:bak|dist|old)|ucf-(?:bak|dist|old))$/,
    ],
    [
        '/var/cache/debconf',
        /-old$/,
    ],
] as const) {
    for await (const file of scanFiles(dir)) if (pattern.test(file)) await new Path(file).rm({ force: true });
}

// The image build and first logins leave these in the homes. The Bun that scripts-kit downloads stays for the bootstrap.
for (const home of homes) {
    await emptyDirectory(home.join('.cache'), ['scripts-kit']);
    // Left empty once the snaps that kept data in it are removed.
    const snapDir = home.join('snap');
    if (await snapDir.exists() && (await snapDir.readdir()).length === 0) await snapDir.rmdir();
    for (const name of [
        '.bash_history',
        '.lesshst',
        '.python_history',
        '.sudo_as_admin_successful',
        '.viminfo',
        '.wget-hsts',
    ]) {
        await home.join(name).rm({ force: true });
    }
}

await run`systemd-tmpfiles --clean`;
logger.success('Pruned; run the bootstrap next.');
