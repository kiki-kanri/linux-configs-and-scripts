// Usage: sudo scripts/kit/run.sh scripts/install/nginx.ts

import { Command } from '@commander-js/extra-typings';
import { run } from '@kikiutils/scripts-kit/exec';
import {
    getArch,
    readSupportedOsRelease,
} from '@kikiutils/scripts-kit/linux/os';
import { getPasswdEntry } from '@kikiutils/scripts-kit/linux/users';
import { logger } from '@kikiutils/scripts-kit/logger';
import { confirm } from '@kikiutils/scripts-kit/prompt';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

import {
    nginxSources,
    nginxWebPorts,
} from '../constants/nginx';
import * as paths from '../constants/paths';
import { installConf } from '../libs/conf';
import { buildNginx } from '../libs/nginx/build';
import {
    installNginxJails,
    syncNginxConf,
} from '../libs/nginx/conf';
import { markApplied } from '../libs/state';
import {
    isPortAllowed,
    readUfwRules,
} from '../libs/ufw';

const previousBinaryPath = paths.nginx.binPath.withName('nginx.old');

new Command().description('Builds nginx from source with HTTP/3 on a static OpenSSL, Brotli, zstd and headers-more, tuned for this machine\'s CPU, and installs it with the repository\'s configuration, the daily Cloudflare address update, log rotation and, where Fail2Ban is installed, its nginx jails. Every run rebuilds and restarts nginx; the compiler cache makes a rebuild of unchanged sources quick. On a rerun nginx.conf follows the repository again except for the per-host tunables; the previous file is kept as nginx.conf.old. Sites in domains/, the generated public/ssls files and certs/ are never touched.').parse();

assertRoot();
await readSupportedOsRelease();
if (getArch('debian') !== 'amd64') throw new Error('Only x86-64 is supported: the build flags are not verified on other architectures.');

const {
    binary,
    buildDir,
    confDir,
} = await buildNginx();

logger.info('Installing nginx...');
if (!await getPasswdEntry('nginx')) {
    await run`useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin nginx`;
}

await new Path('/var/cache/nginx').makeDirectory(0o755);
await new Path('/var/log/nginx').makeDirectory(0o755);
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

const trustedProxiesPath = paths.nginx.prefixDir.join('conf.d/trusted-proxies.conf');
if (!await trustedProxiesPath.exists()) {
    await trustedProxiesPath.replaceFile(
        `# The proxies in front of this nginx, such as another nginx that ends TLS, one per line as: set_real_ip_from ADDRESS_OR_CIDR;
# Every site then takes the visitor address from X-Forwarded-For on their connections; list only the proxy itself, never a whole network.
# Apply with: systemctl reload nginx.service
`,
        0o644,
    );
}

try {
    // With the new binary, while the installed one still serves.
    await run`${binary.value} -t -q`;
} catch (error) {
    await restoreConf();
    throw new Error('The new nginx rejects the configuration; the previous configuration is back and the running nginx was not touched. Fix the site it names, then rerun.', { cause: error });
}

const hasPrevious = await paths.nginx.binPath.exists();
if (hasPrevious) await paths.nginx.binPath.copyFile(previousBinaryPath);
// Renamed into place: a running nginx keeps executing the file it started from.
await paths.nginx.binPath.replaceFile(await binary.readFile(), 0o755);
await installConf('etc/systemd/system/nginx.service', 0o644);
await run`systemctl daemon-reload`;
await run`systemctl --quiet enable nginx.service`;
try {
    await run`systemctl restart nginx.service`;
} catch (error) {
    // A first install has nothing to go back to and stays in place for the rerun.
    if (!hasPrevious) throw new Error('nginx did not start, most likely because another service holds its ports. Inspect journalctl -u nginx, then rerun.', { cause: error });
    await paths.nginx.binPath.replaceFile(await previousBinaryPath.readFile(), 0o755);
    await restoreConf();
    await run({ reject: false })`systemctl restart nginx.service`;
    throw new Error('nginx did not start with the new build; the previous binary and configuration are back. Inspect journalctl -u nginx.', { cause: error });
}

await installConf('etc/logrotate.d/nginx', 0o644);
await installConf('etc/systemd/system/cloudflare-nginx-update.service', 0o644);
await installConf('etc/systemd/system/cloudflare-nginx-update.timer', 0o644);
await run`systemctl daemon-reload`;
await run`systemctl --quiet enable --now cloudflare-nginx-update.timer`;

if (await new Path('/etc/fail2ban').exists()) {
    logger.info('Installing the Fail2Ban jails for nginx...');
    await installNginxJails();
    await run`fail2ban-client -t`;
    await run`systemctl daemon-reload`;
    await run`systemctl restart fail2ban.service`;
} else {
    logger.info('Fail2Ban is not installed, so its nginx jails were skipped; scripts/security/fail2ban.ts adds them.');
}

await buildDir.remove();

if (Bun.which('ufw')) {
    // A rule limited to some sources, such as Cloudflare's addresses, or to an interface or address does not open the port to the web.
    const rules = await readUfwRules();
    const missing = nginxWebPorts.filter(({ port, protocol }) => !isPortAllowed(rules, port, protocol, { unrestricted: true }));
    const missingRules = [...Map.groupBy(missing, ({ comment, protocol }) => `${comment} ${protocol}`).values()].map((ports) => ({
        comment: ports[0]!.comment,
        rule: `${ports.map(({ port }) => port).join(',')}/${ports[0]!.protocol}`,
    }));

    if (missingRules.length > 0) {
        const commands = missingRules.map(({ comment, rule }) => `ufw allow ${rule} comment ${comment}`).join('; ');
        // Some hosts run nginx without serving the internet.
        if (
            process.stdin.isTTY
            && await confirm({
                default: true,
                message: `Allow the web ports in UFW (${commands})?`,
            })
        ) {
            for (const { comment, rule } of missingRules) await run`ufw allow ${rule} comment ${comment}`;
        } else {
            logger.info(`UFW is left alone; allow the web ports with: ${commands}`);
        }
    }
}

const { stderr: version } = await execa`${paths.nginx.binPath.value} -v`;
await markApplied();
logger.success(`nginx installed: ${version.replace('nginx version: ', '')} with ${nginxSources.openssl.directory}`);
