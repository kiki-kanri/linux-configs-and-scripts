// Usage: sudo scripts/kit/run.sh scripts/install/chewing.ts [--remove-others <yes|no>]

import { Command } from '@commander-js/extra-typings';
import {
    run,
    runParsed,
} from '@kikiutils/scripts-kit/exec';
import {
    installMissingPackages,
    listInstalledPackages,
    purgePackages,
    selectPurgeable,
} from '@kikiutils/scripts-kit/linux/apt';
import { listLoginUsers } from '@kikiutils/scripts-kit/linux/users';
import { logger } from '@kikiutils/scripts-kit/logger';
import { resolveValue } from '@kikiutils/scripts-kit/prompt';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';

import { installConf } from '../libs/conf';
import { markApplied } from '../libs/state';

const inputSource = '(\'ibus\', \'chewing\')';

// What Ubuntu's installer adds for either Chinese language, beside Chewing. With the libraries that depend on the data packages of fcitx5, and libime, which depends on those in turn.
const otherPackages = /^(?:fcitx5|lib(?:fcitx5|ime)|gnome-user-docs-zh-hans|ibus-(?:libpinyin|m17n|table)|language-pack-(?:gnome-)?zh-hans)/;

const options = new Command()
    .description('Installs the Chewing (Zhuyin) input method for GNOME, with the right Shift switching between Chinese and English by default, and adds it to the input sources of every logged-in regular user, after the ones they have. Can also remove the other input methods and the Simplified Chinese packages Ubuntu\'s installer adds for a Chinese language.')
    .option('--remove-others <yes|no>', 'whether to remove all of fcitx5, the Pinyin, m17n and all table input methods (such as Cangjie, Quick and Wubi) of ibus, and the Simplified Chinese translations, with every package nothing needs any more; without it, asked when run from a terminal and kept otherwise')
    .parse()
    .opts();

assertRoot();
const installed = await listInstalledPackages();
// Another desktop may be using fcitx5, which this can remove, and does not read the settings made here.
if (!installed.has('gnome-shell')) throw new Error('This sets Chewing up for GNOME, which is not installed; on another desktop, install fcitx5 and fcitx5-chewing instead.');
const others = [...installed].filter((name) => otherPackages.test(name));
const removeOthers = others.length > 0 && await resolveValue({
    default: 'no',
    choices: [
        'yes',
        'no',
    ],
    message: 'Remove all of fcitx5, the Pinyin, m17n and all table input methods (such as Cangjie, Quick and Wubi) of ibus, and the Simplified Chinese translations',
    value: options.removeOthers,
}) === 'yes';

await installMissingPackages([
    'ibus-chewing',
    // gsettings and glib-compile-schemas.
    'libglib2.0-bin',
]);

const overridePath = await installConf('usr/share/glib-2.0/schemas/90_linux-configs-chewing.gschema.override', 0o644);
await run`glib-compile-schemas ${overridePath.parent.value}`;

for (const {
    name,
    uid,
} of await listLoginUsers()) {
    if (uid === 0) continue;
    // Through the user's own session bus: a running desktop would not notice, and could overwrite, a change made beside it.
    const runtimeDir = new Path('/run/user', String(uid));
    const bus = runtimeDir.join('bus');
    if (!await bus.exists()) {
        logger.warn(`${name} is not logged in; add Chewing in Settings > Keyboard, or rerun this after logging in.`);
        continue;
    }

    const gsettings = [
        'runuser',
        '-u',
        name,
        '--',
        'env',
        // A root login, over SSH for one, has a bus of its own, which runuser would pass on; gsettings exits with 0 even when it cannot save.
        `DBUS_SESSION_BUS_ADDRESS=unix:path=${bus.value}`,
        `XDG_RUNTIME_DIR=${runtimeDir.value}`,
        'gsettings',
    ];

    const { stdout: sources } = await runParsed`${gsettings} get org.gnome.desktop.input-sources sources`;
    if (sources.includes(inputSource)) {
        logger.info(`${name}: Chewing is already an input source.`);
        continue;
    }

    // An empty list prints as @a(ss) [].
    const current = sources.startsWith('[') ? sources.slice(1, -1) : '(\'xkb\', \'us\')';
    await run`${gsettings} set org.gnome.desktop.input-sources sources ${`[${current}, ${inputSource}]`}`;
    logger.success(`${name}: Chewing added to the input sources.`);
}

if (removeOthers) {
    const packages = await selectPurgeable(others);
    if (packages.length > 0) {
        logger.info(`Removing ${packages.join(', ')} and unused dependencies...`);
        await purgePackages(packages, { autoremove: true });
    }
}

await markApplied();
logger.success('Chewing installed. Log out and back in, then switch input sources with Super+Space.');
