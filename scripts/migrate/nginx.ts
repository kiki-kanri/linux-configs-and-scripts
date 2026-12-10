// Usage: sudo scripts/kit/run.sh scripts/migrate/nginx.ts

import type { Stats } from 'node:fs';

import { Command } from '@commander-js/extra-typings';
import {
    execaParsed,
    run,
} from '@kikiutils/scripts-kit/exec';
import { logger } from '@kikiutils/scripts-kit/logger';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';

import * as paths from '../constants/paths';
import { installConf } from '../libs/conf';

new Command().description('Removes what the earlier nginx installer left on a host, ahead of scripts/install/nginx.ts. The result still passes the test of the installed nginx, so the running one keeps working until install/nginx.ts replaces it; nothing is reloaded.').parse();

const prefixDir = paths.nginx.dir;
const domainsDir = paths.nginx.domains;
const mainPath = prefixDir.join('nginx.conf');

// Next to conf.d/default-servers.conf, the old default servers make nginx refuse to start; a site still including the WebSocket snippet next to the new proxies/default.conf sends both headers twice. The replacements are installed here, not left to install/nginx.ts, because a Fail2Ban ban reloads the running nginx before that.
const replacements = [
    'etc/nginx/conf.d/default-servers.conf',
    'etc/nginx/public/proxies/default-no-host.conf',
    'etc/nginx/public/proxies/default.conf',
];

const legacyConfPaths = [
    domainsDir.join('default.conf'),
    domainsDir.join('ssl-example.conf.d'),
    prefixDir.join('public/proxies/websocket.conf'),
    prefixDir.join('public/ssls/example.conf'),
    prefixDir.join('conf.d/.gitkeep'),
    // The deny file the jails shared before each got its own; no jail clears its bans any more.
    prefixDir.join('conf.d/fail2ban-deny.conf'),
];

const geoipLoad = /^[ \t]*load_module[ \t]+\S*geoip2?_module\.so;[ \t]*(?:\n|$)/gm;
const websocketInclude = /^[ \t]*include[ \t]+public\/proxies\/websocket\.conf;[ \t]*(?:\n|$)/gm;

// The new build has no dynamic modules; the old GeoIP modules and the build info lived here.
const legacyLibDir = new Path('/usr/lib/nginx');
// The new updater is update-cloudflare-nginx.sh, installed with its unit by install/nginx.ts. Until then the old unit's daily run fails, which leaves the current address list in place.
const legacyUpdaterPath = new Path('/usr/local/sbin/update-cloudflare-nginx');
// Attaches to /usr/sbin/nginx and would keep confining the new build, whose files it does not describe.
const apparmorProfilePath = new Path('/etc/apparmor.d/usr.sbin.nginx');
// Created empty for additions; kept when it has some.
const apparmorLocalPath = new Path('/etc/apparmor.d/local/usr.sbin.nginx');
// Installed for the GeoIP modules. Marked automatic rather than purged: something else may still depend on it.
const maxmindPackage = 'libmaxminddb0';

interface Saved {
    data: Uint8Array;
    stat: Stats;
}

async function listSiteFiles() {
    if (!await domainsDir.exists()) return [];
    return (await domainsDir.readdir({
        recursive: true,
        withFileTypes: true,
    })).filter((entry) => entry.isFile()).map((entry) => new Path(entry.parentPath, entry.name));
}

async function migrateConf() {
    const previous = new Map<string, Saved | undefined>();

    async function save(path: Path) {
        if (previous.has(path.value)) return;
        const stat = await path.lstat({ throwIfNoEntry: false });
        previous.set(
            path.value,
            stat
                ? {
                    data: await path.readFile(),
                    stat,
                }
                : undefined,
        );
    }

    async function strip(path: Path, pattern: RegExp) {
        const content = await path.readFile('utf8');
        const stripped = content.replaceAll(pattern, '');
        if (stripped === content) return;
        await save(path);
        await writeAs(path, stripped, await path.lstat());
    }

    try {
        for (const conf of replacements) {
            await save(new Path('/', conf));
            await installConf(conf, 0o644);
        }

        await strip(mainPath, geoipLoad);
        for (const path of await listSiteFiles()) await strip(path, websocketInclude);
        for (const path of legacyConfPaths) {
            await save(path);
            await path.rm({ force: true });
        }

        await run`nginx -t -q`;
    } catch (error) {
        for (const [file, saved] of previous) {
            const path = new Path(file);
            if (saved) await writeAs(path, saved.data, saved.stat);
            else await path.rm({ force: true });
        }

        throw new Error('The installed nginx rejects the migrated configuration; every file is back as it was. Fix what nginx names, then rerun.', { cause: error });
    }
}

async function removeApparmorProfile() {
    if (!await apparmorProfilePath.exists()) return;
    const loadedPath = new Path('/sys/kernel/security/apparmor/profiles');
    // One "<name> (<mode>)" line per profile.
    const loaded = (await loadedPath.readFileIfExists('utf8'))?.split('\n').some((line) => line.startsWith('nginx (')) ?? false;
    if (loaded) await run`apparmor_parser --remove ${apparmorProfilePath.value}`;
    await apparmorProfilePath.rm();
    if ((await apparmorLocalPath.readFileIfExists())?.length === 0) await apparmorLocalPath.rm();
}

// Sites may belong to an administrator who edits them without root, so a rewritten or restored file keeps its owner and mode.
async function writeAs(path: Path, data: string | Uint8Array, stat: Stats) {
    await path.replaceFile(data, stat.mode & 0o7777);
    await path.chown(stat.uid, stat.gid);
}

assertRoot();

logger.info('Migrating the nginx configuration...');
await migrateConf();

logger.info('Removing the leftovers of the earlier installer...');
await removeApparmorProfile();
// A running nginx keeps the modules it loaded mapped.
await legacyLibDir.remove();
await legacyUpdaterPath.rm({ force: true });
// Configuration backups, /etc/nginx.bak and its rotations /etc/nginx.bak.<YYYYmmddHHMMSS>.
for (const name of await new Path('/etc').readdir()) {
    if (/^nginx\.bak(?:\.\d{14})?$/.test(name)) await new Path('/etc', name).remove();
}

if ((await execaParsed({ reject: false })`apt-mark showmanual ${maxmindPackage}`).stdout.trim() === maxmindPackage) {
    await run`apt-mark auto ${maxmindPackage}`;
}

logger.success('nginx migrated; run scripts/install/nginx.ts next.');
