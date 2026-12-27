// Usage: sudo scripts/kit/run.sh scripts/system/desktop.ts [--connectivity-check <yes|no>] [--printing <yes|no>]

import { Command } from '@commander-js/extra-typings';
import {
    run,
    runParsed,
} from '@kikiutils/scripts-kit/exec';
import {
    listInstalledPackages,
    purgePackages,
    selectPurgeable,
} from '@kikiutils/scripts-kit/linux/apt';
import { isUnitEnabled } from '@kikiutils/scripts-kit/linux/systemd';
import { logger } from '@kikiutils/scripts-kit/logger';
import { resolveValue } from '@kikiutils/scripts-kit/prompt';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';
import { merge } from 'es-toolkit';
import { objectEntries } from 'ts-extras';

import { isDesktop } from '../libs/desktop';
import { removeSnaps } from '../libs/snap';
import { markApplied } from '../libs/state';

// Enforced settings; read whether the application is installed now or later.
const policies: Array<[string, object]> = [
    [
        '/etc/firefox/policies/policies.json',
        {
            policies: {
                DisableFirefoxStudies: true,
                DisableTelemetry: true,
            },
        },
    ],
    [
        '/etc/vscode/policy.json',
        { TelemetryLevel: 'off' },
    ],
];

// With their plugins, language packs and data, which are packages of their own.
const removedApps = /^(?:libreoffice|remmina|rhythmbox|shotwell|thunderbird)(?:-|$)/;
const removedPackages = new Set([
    'cups-browsed',
    'deja-dup',
    'gnome-calendar',
    'gnome-characters',
    'gnome-clocks',
    'gnome-font-viewer',
    'gnome-logs',
    'gnome-snapshot',
    'hplip',
    'hwctl',
    // LibreOffice's Python bridge; left out, it would hold back the packages it depends on.
    'python3-uno',
    'showtime',
    'simple-scan',
    'sysprof',
    'transmission-gtk',
    'usb-creator-gtk',
]);

// The switch in GNOME's Settings > Privacy > Connectivity, which NetworkManager remembers.
const networkManager = [
    'org.freedesktop.NetworkManager',
    '/org/freedesktop/NetworkManager',
    'org.freedesktop.NetworkManager',
];

// By the package that ships them.
const printingUnits = {
    'avahi-daemon': [
        'avahi-daemon.service',
        'avahi-daemon.socket',
    ],
    'cups-daemon': [
        'cups.path',
        'cups.service',
        'cups.socket',
    ],
};

const options = new Command()
    .description('On a desktop, removes cups-browsed, HPLIP, LibreOffice, Remmina, Rhythmbox, Shotwell, Thunderbird, Transmission, Ubuntu\'s hardware certification check (hwctl) and GNOME\'s backup, calendar, camera, characters, clocks, font viewer, logs, scanner, Sysprof, USB creator and video player apps, with every package nothing needs any more; CUPS itself stays installed, and unless printing is turned off still finds network printers. Files in the home directories are kept, except that Thunderbird\'s, which live in its snap, go into a snapshot that snapd deletes after 31 days by default. Also turns off telemetry in Firefox, with its studies, and VS Code through their policy files, keeping other policies there. Does nothing on a host without a display manager.')
    .option('--connectivity-check <yes|no>', 'whether NetworkManager regularly contacts the distribution\'s server to detect login pages of public networks; without it, the current setting is offered for confirmation when run from a terminal and kept otherwise')
    .option('--printing <yes|no>', 'whether CUPS runs, and Avahi, which finds printers and other devices on the local network and resolves .local names; without it, the current setting is offered for confirmation when run from a terminal and kept otherwise')
    .parse()
    .opts();

assertRoot();
if (await isDesktop()) {
    // Fails without NetworkManager, and is false where no address to check is configured, as on Debian without its connectivity package.
    if ((await runParsed({ reject: false })`busctl get-property ${networkManager} ConnectivityCheckAvailable`).stdout === 'b true') {
        const current = (await runParsed`busctl get-property ${networkManager} ConnectivityCheckEnabled`).stdout === 'b true' ? 'yes' : 'no';
        const connectivityCheck = await resolveValue({
            default: current,
            choices: [
                'yes',
                'no',
            ],
            message: 'Connectivity check, which regularly contacts the distribution\'s server and opens the login pages of public Wi-Fi',
            value: options.connectivityCheck,
        });

        if (connectivityCheck !== current) await run`busctl set-property ${networkManager} ConnectivityCheckEnabled b ${String(connectivityCheck === 'yes')}`;
    }

    const installed = await listInstalledPackages();
    // Turned off, not removed: apt would install another print service in the place of CUPS.
    if (installed.has('cups-daemon')) {
        const current = await isUnitEnabled('cups.service') ? 'yes' : 'no';
        const printing = await resolveValue({
            default: current,
            choices: [
                'yes',
                'no',
            ],
            message: 'Printing, and finding printers and other devices on the local network',
            value: options.printing,
        });

        const units = objectEntries(printingUnits).flatMap(([name, units]) => installed.has(name) ? units : []);
        // The option applies even when it matches: CUPS turned off by hand may have left Avahi, or the socket that starts CUPS, on.
        if (options.printing || printing !== current) await run`systemctl --quiet ${printing === 'yes' ? 'enable' : 'disable'} --now ${units}`;
    }

    // Before the packages of those names, of which Thunderbird's only installs the snap.
    await removeSnaps([
        'hwctl',
        'thunderbird',
    ]);

    const packages = await selectPurgeable([...installed].filter((name) => removedPackages.has(name) || removedApps.test(name)));
    if (packages.length > 0) {
        logger.info(`Removing ${packages.join(', ')} and unused dependencies...`);
        await purgePackages(packages, { autoremove: true });
    }

    logger.info('Turning off telemetry in Firefox and VS Code...');
    for (const [file, settings] of policies) {
        const path = new Path(file);
        const text = await path.readFileIfExists('utf8');
        await path.parent.makeDirectory(0o755);
        // Merged: neither application reads a second file the administrator's own policies could go into.
        await path.replaceFile(`${JSON.stringify(merge(JSON.parse(text ?? '{}'), settings), undefined, 4)}\n`, text === undefined ? 0o644 : undefined);
    }

    logger.success('Desktop packages pruned and telemetry policies set.');
} else {
    logger.info('No display manager is installed; nothing to do.');
}

await markApplied();
