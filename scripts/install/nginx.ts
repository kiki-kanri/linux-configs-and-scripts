// Usage: sudo scripts/kit/run.sh scripts/install/nginx.ts

import { Command } from '@commander-js/extra-typings';
import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

import { nginxSources } from '../constants/nginx';
import { installConf } from '../libs/conf';
import { run } from '../libs/exec';
import {
    makeDirectory,
    replaceFile,
} from '../libs/fs';
import { buildNginx } from '../libs/nginx/build';
import { syncNginxConf } from '../libs/nginx/conf';
import {
    assertRoot,
    getDebianArch,
    readSupportedOsRelease,
} from '../libs/system';

const binaryPath = new Path('/usr/sbin/nginx');
const previousBinaryPath = binaryPath.withName('nginx.old');

new Command().description('Builds nginx from source with HTTP/3 on a static OpenSSL, Brotli, zstd and headers-more, tuned for this machine\'s CPU, and installs it with the repository\'s configuration, the daily Cloudflare address update, log rotation and, where Fail2Ban is installed, its nginx jails. Every run rebuilds and restarts nginx; the compiler cache makes a rebuild of unchanged sources quick. On a rerun nginx.conf follows the repository again except for the per-host settings (worker and connection limits, client body size and timeouts, keepalive timeout, resolver); the previous file is kept as nginx.conf.old. Sites in domains/, the generated public/ssls files and certs/ are never touched.').parse();

assertRoot();
const osRelease = await readSupportedOsRelease();
if (getDebianArch() !== 'amd64') throw new Error('Only x86-64 is supported: the build flags are not verified on other architectures.');
// apt.llvm.org has no repository for Ubuntu 26.10 yet, and the packages for 26.04 install on it. They are only there
// for the build, so one that stops installing fails the run before anything of the running nginx is touched.
const llvmCodename = osRelease.release === 'ubuntu:26.10' ? 'resolute' : osRelease.versionCodename;

const {
    binary,
    buildDir,
    confDir,
} = await buildNginx(llvmCodename);

logger.info('Installing nginx...');
if ((await execa({ reject: false })`id --user nginx`).failed) {
    await run`useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin nginx`;
}

await makeDirectory(new Path('/var/cache/nginx'), 0o755);
await makeDirectory(new Path('/var/log/nginx'), 0o755);
// The distribution's package would put its own binary, unit and configuration over these.
await run`apt-mark hold nginx`;

const restoreConf = await syncNginxConf(confDir);
const cloudflareUpdaterPath = await installConf('usr/local/sbin/update-cloudflare-nginx.sh', 0o755);
try {
    // Before the test: a site that includes public/access/cloudflare-only.conf needs the variable this file defines.
    await run`${cloudflareUpdaterPath.value} --no-reload`;
} catch {
    logger.warn(`Could not fetch the Cloudflare address ranges; ${cloudflareUpdaterPath.value} retries daily, or run it by hand.`);
}

try {
    // With the new binary, while the installed one still serves.
    await run`${binary.value} -t`;
} catch (error) {
    await restoreConf();
    throw new Error('The new nginx rejects the configuration; the previous configuration is back and the running nginx was not touched. Fix the site it names, then rerun.', { cause: error });
}

const hasPrevious = await binaryPath.exists();
if (hasPrevious) await binaryPath.copyFile(previousBinaryPath);
// Renamed into place: a running nginx keeps executing the file it started from.
await replaceFile(binaryPath, await binary.readFile(), 0o755);
await installConf('etc/systemd/system/nginx.service', 0o644);
await run`systemctl daemon-reload`;
await run`systemctl enable nginx.service`;
try {
    await run`systemctl restart nginx.service`;
} catch (error) {
    // A first install has nothing to go back to and stays in place for the rerun.
    if (!hasPrevious) throw new Error('nginx did not start, most likely because another service holds its ports. Inspect journalctl -u nginx, then rerun.', { cause: error });
    await replaceFile(binaryPath, await previousBinaryPath.readFile(), 0o755);
    await restoreConf();
    await run({ reject: false })`systemctl restart nginx.service`;
    throw new Error('nginx did not start with the new build; the previous binary and configuration are back. Inspect journalctl -u nginx.', { cause: error });
}

await installConf('etc/logrotate.d/nginx', 0o644);
await installConf('etc/systemd/system/cloudflare-nginx-update.service', 0o644);
await installConf('etc/systemd/system/cloudflare-nginx-update.timer', 0o644);
await run`systemctl daemon-reload`;
await run`systemctl enable --now cloudflare-nginx-update.timer`;

if (await new Path('/etc/fail2ban').exists()) {
    logger.info('Installing the Fail2Ban jails for nginx...');
    await installConf('etc/fail2ban/action.d/nginx-deny.conf', 0o644);
    await installConf('etc/fail2ban/jail.d/30-nginx.local', 0o644);
    await installConf('etc/systemd/system/fail2ban.service.d/10-nginx-ordering.conf', 0o644);
    await run`fail2ban-client -t`;
    await run`systemctl daemon-reload`;
    await run`systemctl restart fail2ban.service`;
} else {
    logger.info('Fail2Ban is not installed, so its nginx jails were skipped; run scripts/security/fail2ban.ts, then rerun.');
}

await buildDir.rm({
    force: true,
    recursive: true,
});

const { stderr: version } = await execa`${binaryPath.value} -v`;
logger.success(`${version.replace('nginx version: ', '')} installed with ${nginxSources.openssl.directory}.`);
logger.info('UFW is left alone; allow the web ports with: ufw allow 80/tcp; ufw allow 443/tcp; ufw allow 443/udp');
