import { Path } from '@kikiutils/shared/classes/path';

import { anyExists } from '../libs/cleanup';
import type { CleanupTask } from '../libs/cleanup';
import { installConf } from '../libs/conf';
import { run } from '../libs/exec';
import { replaceFile } from '../libs/fs';

// Earlier versions kept the default servers in domains/default.conf, the ssls/ template as ssls/example.conf and the
// WebSocket headers in their own snippet. Next to conf.d/default-servers.conf, the old default servers make nginx
// refuse to start; a site still including the snippet next to the new proxies/default.conf sends both headers twice.
// The replacements are installed here instead of left to install/nginx.ts, so the result also works with the old
// binary. Run it before install/nginx.ts: until then the duplicate default servers fail that script's test. The GeoIP2 modules are no longer built; nginx.conf stops loading
// them here, and they are removed once the configuration passes the test.
const prefixDir = new Path('/etc/nginx');
const domainsDir = prefixDir.join('domains');
const mainPath = prefixDir.join('nginx.conf');
const modulesDir = new Path('/usr/lib/nginx/modules');
const geoipModulePaths = [
    modulesDir.join('ngx_http_geoip2_module.so'),
    modulesDir.join('ngx_stream_geoip2_module.so'),
];

const legacyPaths = [
    domainsDir.join('default.conf'),
    prefixDir.join('public/proxies/websocket.conf'),
    prefixDir.join('public/ssls/example.conf'),
];

const replacements = [
    'etc/nginx/conf.d/default-servers.conf',
    'etc/nginx/public/proxies/default-no-host.conf',
    'etc/nginx/public/proxies/default.conf',
];

const geoipLoad = /^[ \t]*load_module[ \t]+\S*geoip2_module\.so;[ \t]*(?:\n|$)/gm;
const websocketInclude = /^[ \t]*include[ \t]+public\/proxies\/websocket\.conf;[ \t]*(?:\n|$)/gm;

/** nginx.conf without the GeoIP2 modules and the sites in domains/ without the snippet's includes, where they differ. */
async function stripLegacyLines() {
    const files = new Map<string, string>();

    async function strip(path: Path, pattern: RegExp) {
        const content = await path.readFile('utf8');
        const stripped = content.replaceAll(pattern, '');
        if (stripped !== content) files.set(path.value, stripped);
    }

    if (await mainPath.exists()) await strip(mainPath, geoipLoad);
    if (!await domainsDir.exists()) return files;
    for (const entry of await domainsDir.readdir({
        recursive: true,
        withFileTypes: true,
    })) {
        if (entry.isFile()) await strip(new Path(entry.parentPath, entry.name), websocketInclude);
    }

    return files;
}

export const task: CleanupTask = {
    description: 'the nginx default servers in domains/, the WebSocket snippet and its includes, ssls/example.conf and the GeoIP2 modules',
    isPresent: async () => await anyExists([
        ...legacyPaths,
        ...geoipModulePaths,
    ]) || (await stripLegacyLines()).size > 0,
    remove: async () => {
        // Keyed by the path string; undefined for a file that did not exist.
        const previous = new Map<string, Uint8Array | undefined>();

        async function save(path: Path) {
            if (!previous.has(path.value)) previous.set(path.value, await path.exists() ? await path.readFile() : undefined);
        }

        try {
            for (const conf of replacements) {
                await save(new Path('/', conf));
                await installConf(conf, 0o644);
            }

            for (const [file, content] of await stripLegacyLines()) {
                const path = new Path(file);
                await save(path);
                await replaceFile(path, content);
            }

            for (const path of legacyPaths) {
                await save(path);
                await path.rm({ force: true });
            }

            await run`nginx -t`;
        } catch (error) {
            for (const [file, data] of previous) {
                const path = new Path(file);
                // An existing file keeps its mode.
                if (data) await replaceFile(path, data, await path.exists() ? undefined : 0o644);
                else await path.rm({ force: true });
            }

            throw error;
        }

        // A running nginx keeps the modules it loaded mapped.
        for (const path of geoipModulePaths) await path.rm({ force: true });

        // No reload: the running nginx keeps the old configuration until its next reload or restart.
    },
};
