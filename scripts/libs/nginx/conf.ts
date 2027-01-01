import { run } from '@kikiutils/scripts-kit/exec';
import { backupFiles } from '@kikiutils/scripts-kit/files';
import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';

import * as paths from '../../constants/paths';
import {
    installFile,
    listConfFiles,
} from '../conf';

const prefixDir = paths.nginx.prefixDir;

// What an administrator adjusts per host. Their values survive a reinstall; every other line of nginx.conf follows the repository, and a setting the new file no longer has is dropped.
const tunables = [
    'client_body_timeout',
    'client_header_timeout',
    'client_max_body_size',
    'keepalive_timeout',
    'resolver',
    'worker_connections',
    'worker_processes',
    'worker_rlimit_nofile',
];

const upstreamFiles = [
    'fastcgi.conf',
    'fastcgi_params',
    'mime.types',
    'scgi_params',
    'uwsgi_params',
];

export function carryOverTunables(next: string, previous: string) {
    for (const name of tunables) {
        const pattern = new RegExp(`^([ \\t]*${name}[ \\t]+)([^;\\n]+;)`, 'm');
        const value = pattern.exec(previous)?.[2];
        if (value) next = next.replace(pattern, (_, head: string) => `${head}${value}`);
    }

    return next;
}

/**
 * Installs the configuration the repository manages and, given the conf directory of the nginx source, the files from there. The sites in domains/, public/ssls/<domain>.conf and certs/ belong to the host: their directories are only created. Every file is put back as it was when the given nginx binary rejects the result, or by the returned function.
 */
export async function syncNginxConf(binary: Path, upstreamConfDir?: Path) {
    // Keyed by the path string: nginx.conf is set twice, and two Path objects of one file are two keys.
    const files = new Map<string, string | Uint8Array>();
    for (const { source, target } of await listConfFiles('etc/nginx')) files.set(target.value, await source.readFile());

    if (upstreamConfDir) {
        for (const file of upstreamFiles) files.set(prefixDir.join(file).value, await upstreamConfDir.join(file).readFile());
    }

    const previousMain = await paths.nginx.mainConfPath.readFileIfExists('utf8');
    if (previousMain !== undefined) {
        const main = carryOverTunables(await paths.repo.confDir.join('etc/nginx/nginx.conf').readFile('utf8'), previousMain);
        files.set(paths.nginx.mainConfPath.value, main);
        if (main !== previousMain) {
            // The values above are carried over; anything else changed by hand is only kept here.
            const oldPath = paths.nginx.mainConfPath.withName('nginx.conf.old');
            await oldPath.replaceFile(previousMain, 0o644);
            logger.info(`${paths.nginx.mainConfPath.value} changed; the previous file is ${oldPath.value}.`);
        }
    }

    await paths.nginx.domainsDir.makeDirectory(0o755);
    await paths.nginx.sslsDir.makeDirectory(0o755);
    await paths.nginx.certsDir.makeDirectory(0o700);

    const restore = await backupFiles([...files.keys()].map((file) => new Path(file)));
    for (const [file, data] of files) await installFile(new Path(file), data, 0o644);

    try {
        await run`${binary.value} -t -q`;
    } catch (error) {
        await restore();
        throw new Error('nginx rejects the new configuration; the previous configuration is back and the running nginx was not touched. Fix the site it names and rerun; if the cause is not a site, the installed nginx is too old for the configuration: run scripts/install/nginx/index.ts.', { cause: error });
    }

    return restore;
}
