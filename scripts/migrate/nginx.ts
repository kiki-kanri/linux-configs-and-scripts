// Usage: sudo scripts/kit/run.sh scripts/migrate/nginx.ts

import { Command } from '@commander-js/extra-typings';
import {
    run,
    runParsed,
} from '@kikiutils/scripts-kit/exec';
import {
    backupFiles,
    updateTextFile,
} from '@kikiutils/scripts-kit/files';
import { logger } from '@kikiutils/scripts-kit/logger';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';

import * as paths from '../constants/paths';
import { installConf } from '../libs/conf';

new Command().description('Removes what the earlier nginx installer left on a host, ahead of scripts/install/nginx/index.ts. The result still passes the test of the installed nginx, so the running one keeps working until install/nginx/index.ts replaces it; nothing is reloaded.').parse();

// Next to conf.d/default-servers.conf, the old default servers make nginx refuse to start; a site still including the WebSocket snippet next to the new proxies/default.conf sends both headers twice. The replacements are installed here, not left to install/nginx/index.ts, because a Fail2Ban ban reloads the running nginx before that.
const replacements = [
    'etc/nginx/conf.d/default-servers.conf',
    'etc/nginx/public/proxies/default-no-host.conf',
    'etc/nginx/public/proxies/default.conf',
];

const legacyConfPaths = [
    paths.nginx.domainsDir.join('default.conf'),
    paths.nginx.domainsDir.join('ssl-example.conf.d'),
    paths.nginx.prefixDir.join('public/proxies/websocket.conf'),
    paths.nginx.prefixDir.join('public/ssls/example.conf'),
    paths.nginx.prefixDir.join('conf.d/.gitkeep'),
    // The deny file the jails shared before each got its own; no jail clears its bans any more.
    paths.nginx.prefixDir.join('conf.d/fail2ban-deny.conf'),
];

// proxies/default-no-host.conf sends $forwarded_proto, which the old nginx.conf does not define; its map, with the comment above it, goes into the old http block.
const forwardedProtoMap = /^[ \t]*#[^\n]*\n[ \t]*map[^\n]*\$forwarded_proto \{\n[\s\S]*?^[ \t]*\}\n/m;
const httpBlockStart = /^[ \t]*http[ \t]*\{[ \t]*\n/m;
const geoipLoad = /^[ \t]*load_module[ \t]+\S*geoip2?_module\.so;[ \t]*(?:\n|$)/gm;
const websocketInclude = /^[ \t]*include[ \t]+public\/proxies\/websocket\.conf;[ \t]*(?:\n|$)/gm;

// The new build has no dynamic modules; the old GeoIP modules and the build info lived here.
const legacyLibDir = new Path('/usr/lib/nginx');
// The new updater is update-cloudflare-nginx.sh, installed with its unit by install/nginx/index.ts. Until then the old unit's daily run fails, which leaves the current address list in place.
const legacyUpdaterPath = new Path('/usr/local/sbin/update-cloudflare-nginx');
// Attaches to /usr/sbin/nginx and would keep confining the new build, whose files it does not describe.
const apparmorProfilePath = new Path('/etc/apparmor.d/usr.sbin.nginx');
// Created empty for additions; kept when it has some.
const apparmorLocalPath = new Path('/etc/apparmor.d/local/usr.sbin.nginx');
// Installed for the GeoIP modules. Marked automatic rather than purged: something else may still depend on it.
const maxmindPackage = 'libmaxminddb0';

/** Only the sites the migration edits: a rollback rewrites what it backed up, which would break hard links and drop later edits of the others. */
async function listSitesToEdit() {
    if (!await paths.nginx.domainsDir.exists()) return [];
    const sites: Path[] = [];
    for (const entry of await paths.nginx.domainsDir.readdir({
        recursive: true,
        withFileTypes: true,
    })) {
        const path = new Path(entry.parentPath, entry.name);
        if (entry.isFile() && (await path.readFile('utf8')).search(websocketInclude) !== -1) sites.push(path);
    }

    return sites;
}

async function migrateConf() {
    const sitePaths = await listSitesToEdit();
    const restore = await backupFiles([
        ...replacements.map((conf) => new Path('/', conf)),
        paths.nginx.mainConfPath,
        ...sitePaths,
        ...legacyConfPaths,
    ]);

    try {
        for (const conf of replacements) await installConf(conf, 0o644);
        const map = (await paths.repo.confDir.join('etc/nginx/nginx.conf').readFile('utf8')).match(forwardedProtoMap)![0];
        await updateTextFile(
            paths.nginx.mainConfPath,
            (text) => {
                text = text.replaceAll(geoipLoad, '');
                return text.includes('$forwarded_proto') ? text : text.replace(httpBlockStart, (start) => `${start}${map}\n`);
            },
        );

        for (const path of sitePaths) await updateTextFile(path, (text) => text.replaceAll(websocketInclude, ''));
        for (const path of legacyConfPaths) await path.rm({ force: true });
        await run`nginx -t -q`;
    } catch (error) {
        await restore();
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

if ((await runParsed({ reject: false })`apt-mark showmanual ${maxmindPackage}`).stdout.trim() === maxmindPackage) {
    await run`apt-mark auto ${maxmindPackage}`;
}

logger.success('nginx migrated; run scripts/install/nginx/index.ts next.');
