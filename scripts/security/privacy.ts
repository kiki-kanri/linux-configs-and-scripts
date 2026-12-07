// Usage: sudo scripts/kit/run.sh scripts/security/privacy.ts

import { Command } from '@commander-js/extra-typings';
import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';
import { objectEntries } from 'ts-extras';

import { installConf } from '../libs/conf';
import { listInstalledPackages } from '../libs/dpkg';
import {
    execaParsed,
    run,
} from '../libs/exec';
import {
    makeDirectory,
    replaceFile,
} from '../libs/fs';
import { assertRoot } from '../libs/system';

const removedPackages = [
    'kerneloops',
    'landscape-client',
    'popularity-contest',
    'rsyslog',
    'sysstat',
    'ubuntu-insights',
    'ubuntu-report',
    'whoopsie',
];

const apportDefaultsPath = new Path('/etc/default/apport');
// Tools that honor DO_NOT_TRACK still get their own variable: several read only theirs. Bun needs DO_NOT_TRACK itself: its runtime commands do not read the global bunfig, so the telemetry setting there does not reach them.
const telemetryOptOuts = {
    ASTRO_TELEMETRY_DISABLED: '1',
    AZURE_CORE_COLLECT_TELEMETRY: 'no',
    CHECKPOINT_DISABLE: '1',
    CLOUDSDK_CORE_DISABLE_USAGE_REPORTING: 'true',
    DO_NOT_TRACK: '1',
    DOTNET_CLI_TELEMETRY_OPTOUT: '1',
    GATSBY_TELEMETRY_DISABLED: '1',
    HF_HUB_DISABLE_TELEMETRY: '1',
    HOMEBREW_NO_ANALYTICS: '1',
    NEXT_TELEMETRY_DISABLED: '1',
    NG_CLI_ANALYTICS: 'false',
    NUXT_TELEMETRY_DISABLED: '1',
    POWERSHELL_TELEMETRY_OPTOUT: '1',
    SAM_CLI_TELEMETRY: '0',
    STORYBOOK_DISABLE_TELEMETRY: '1',
    TURBO_TELEMETRY_DISABLED: '1',
    YARN_ENABLE_TELEMETRY: '0',
};

new Command().description('Turns off telemetry and usage reporting: removes the reporting packages, stops Ubuntu Pro\'s APT news and ESM fetches, disables apport, masks snapd while no snap is installed, and sets the opt-out variables of common developer tools for login shells and, from the next boot, for system and user services. Also removes rsyslog and sysstat, leaving the journal, capped at 1G, as the only system log.').parse();

/** Units a package does not ship on this release are skipped: stopping one that does not exist fails. */
async function maskUnits(units: string[]) {
    const { stdout } = await execaParsed({ reject: false })`systemctl list-unit-files --no-legend ${units}`;
    const present = stdout.split('\n').map((line) => line.split(/\s+/)[0]!).filter(Boolean);
    if (present.length > 0) await run`systemctl mask --now ${present}`;
}

assertRoot();
const installed = await listInstalledPackages();
const removable: string[] = [];
for (const name of removedPackages.filter((name) => installed.has(name))) {
    // A metapackage depending on one would go with it, and release upgrades rely on the metapackages.
    const { stdout } = await execaParsed`apt-get -s purge ${name}`;
    const dependents = [...stdout.matchAll(/^Purg (\S+)/gm)].map((match) => match[1]!).filter((purged) => !removedPackages.includes(purged));
    if (dependents.length === 0) removable.push(name);
    else logger.warn(`${name} is kept: removing it would also remove ${dependents.join(', ')}.`);
}

if (removable.length > 0) {
    logger.info(`Removing ${removable.join(', ')}...`);
    await run`apt-get purge -y ${removable}`;
}

// Dependencies of the Ubuntu server metapackages: masked, not removed.
if (installed.has('pollinate')) {
    logger.info('Masking pollinate...');
    await maskUnits(['pollinate.service']);
}

if (installed.has('ubuntu-pro-client')) {
    logger.info('Turning off Ubuntu Pro\'s APT news and ESM fetches...');
    await run`pro config set apt_news=false`;
    // Without the ESM cache, the APT hook has nothing to advertise.
    await maskUnits([
        'apt-news.service',
        'esm-cache.service',
    ]);
}

if (installed.has('apport')) {
    logger.info('Disabling apport...');
    const defaults = await apportDefaultsPath.readFile('utf8');
    const disabled = defaults.replace(/^enabled=1$/m, 'enabled=0');
    if (disabled !== defaults) await replaceFile(apportDefaultsPath, disabled);
    await maskUnits([
        'apport-autoreport.path',
        'apport-autoreport.timer',
        'apport.service',
    ]);
}

// It polls the store with the device's details; while snaps are installed it is left alone, as they would stop getting security updates. Checked on disk: snap list needs the daemon, which an earlier run masked.
if (installed.has('snapd') && (await Array.fromAsync(new Bun.Glob('*.snap').scan('/var/lib/snapd/snaps'))).length === 0) {
    logger.info('Masking snapd, which no snap uses...');
    await maskUnits([
        'snapd.seeded.service',
        'snapd.service',
        'snapd.socket',
    ]);
}

logger.info('Setting the telemetry opt-out variables...');
const variables = objectEntries(telemetryOptOuts);
await replaceFile(
    new Path('/etc/profile.d/telemetry.sh'),
    `# shellcheck shell=sh\n# Managed by linux-configs-and-scripts.\n${variables.map(([name, value]) => `export ${name}=${value}`).join('\n')}\n`,
    0o644,
);

// Services do not read /etc/profile.d.
const managerConf = `# Managed by linux-configs-and-scripts.\n[Manager]\nDefaultEnvironment=${variables.map(([name, value]) => `"${name}=${value}"`).join(' ')}\n`;
for (const dir of [
    '/etc/systemd/system.conf.d',
    '/etc/systemd/user.conf.d',
]) {
    const path = new Path(dir, 'zz-linux-configs-telemetry.conf');
    await makeDirectory(path.parent, 0o755);
    await replaceFile(path, managerConf, 0o644);
}

// Go reads its telemetry mode from the user's configuration only; existing users can run go telemetry off.
await installConf('etc/skel/.config/go/telemetry/mode', 0o644);

logger.info('Capping the journal...');
await installConf('etc/systemd/journald.conf.d/zz-linux-configs.conf', 0o644);
await run`systemctl restart systemd-journald.service`;
// Where the journal was only in memory, this boot's entries stay in /run until flushed.
await run`journalctl --flush`;
logger.success('Telemetry turned off; the service environment applies from the next boot.');
