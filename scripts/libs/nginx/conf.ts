import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';

import * as paths from '../../constants/paths';
import { installConf } from '../conf';
import {
    makeDirectory,
    replaceFile,
} from '../fs';

const prefixDir = new Path('/etc/nginx');
const mainPath = prefixDir.join('nginx.conf');
const repoDir = paths.repo.conf.join('etc/nginx');

// What an administrator adjusts per host. Their values survive a reinstall; every other line of nginx.conf follows the
// repository, and a setting the new file no longer has is dropped.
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

function carryOverTunables(next: string, previous: string) {
    for (const name of tunables) {
        const pattern = new RegExp(`^([ \\t]*${name}[ \\t]+)([^;\\n]+;)`, 'm');
        const value = pattern.exec(previous)?.[2];
        if (value) next = next.replace(pattern, (_, head: string) => `${head}${value}`);
    }

    return next;
}

/** The caller tests and restarts Fail2Ban. */
export async function installNginxJails() {
    await installConf('etc/fail2ban/action.d/nginx-deny.conf', 0o644);
    await installConf('etc/fail2ban/jail.d/30-nginx.local', 0o644);
    await installConf('etc/systemd/system/fail2ban.service.d/10-nginx-ordering.conf', 0o644);
}

/**
 * Installs the configuration the repository manages and the files from the nginx source. The sites in domains/,
 * public/ssls/<domain>.conf and certs/ belong to the host: their directories are only created. Returns a function
 * that puts every file back as it was.
 */
export async function syncNginxConf(upstreamConfDir: Path) {
    // Keyed by the path string: nginx.conf is set twice, and two Path objects of one file are two keys.
    const files = new Map<string, string | Uint8Array>();
    for (const entry of await repoDir.readdir({
        recursive: true,
        withFileTypes: true,
    })) {
        if (!entry.isFile() || entry.name === '.gitkeep') continue;
        const source = new Path(entry.parentPath, entry.name);
        files.set(prefixDir.join(repoDir.relative(source)).value, await source.readFile());
    }

    for (const file of upstreamFiles) files.set(prefixDir.join(file).value, await upstreamConfDir.join(file).readFile());

    const previousMain = await mainPath.exists() ? await mainPath.readFile('utf8') : undefined;
    if (previousMain !== undefined) {
        const main = carryOverTunables(await repoDir.join('nginx.conf').readFile('utf8'), previousMain);
        files.set(mainPath.value, main);
        if (main !== previousMain) {
            // The values above are carried over; anything else changed by hand is only kept here.
            const oldPath = mainPath.withName('nginx.conf.old');
            await replaceFile(oldPath, previousMain, 0o644);
            logger.info(`${mainPath.value} changed; the previous file is ${oldPath.value}.`);
        }
    }

    for (const dir of [
        'conf.d',
        'domains',
        'public/ssls',
    ]) await makeDirectory(prefixDir.join(dir), 0o755);

    await makeDirectory(prefixDir.join('certs'), 0o700);

    const previous = new Map<Path, Uint8Array | undefined>();
    for (const [file, data] of files) {
        const path = new Path(file);
        previous.set(path, await path.exists() ? await path.readFile() : undefined);
        await makeDirectory(path.parent, 0o755);
        await replaceFile(path, data, 0o644);
    }

    return async () => {
        for (const [path, data] of previous) {
            if (data) await replaceFile(path, data, 0o644);
            else await path.rm({ force: true });
        }
    };
}
