// Usage: sudo --preserve-env=CF_Token,CF_Zone_ID scripts/kit/run.sh scripts/issue/acme-cert/index.ts [--domain <domain...>] [--cf-zone-id <id>] [--reload-cmd <command>] [--force]

import { Command } from '@commander-js/extra-typings';
import { run } from '@kikiutils/scripts-kit/exec';
import { logger } from '@kikiutils/scripts-kit/logger';
import { resolveValue } from '@kikiutils/scripts-kit/prompt';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';
import { uniq } from 'es-toolkit';

import * as paths from '../../constants/paths';
import { findCloudflareZone } from '../../libs/cloudflare';
import { isDomain } from '../../libs/domain';

const renewSkippedExitCode = 2;

const options = new Command()
    .description('Issues a separate wildcard certificate for each domain through Cloudflare DNS, all with one token, from CF_Token or a prompt.')
    .option('-d, --domain <domain...>', 'apex domains; without it, a terminal asks')
    .option('--cf-zone-id <id>', 'Cloudflare zone ID, or CF_Zone_ID, for a single domain; otherwise looked up, and asked when not found')
    .option('--reload-cmd <command>', 'command acme.sh runs after installing or renewing each certificate', 'systemctl reload nginx')
    .option('-f, --force', 'issue even when a certificate is not due for renewal')
    .parse()
    .opts();

async function issueCertificate(domain: string, token: string, zoneId: string) {
    const certDir = paths.nginx.certsDir.join(domain, 'ecc');
    await certDir.makeDirectory(0o700);

    logger.info(`Issuing an ECC-384 certificate for ${domain} and *.${domain}...`);
    const { exitCode, stdout } = await run({
        env: {
            CF_Token: token,
            // Passed even though acme.sh can look it up: without one it saves the token for the whole account, over the one that renews other domains.
            CF_Zone_ID: zoneId,
        },
        reject: false,
    })`${paths.acmeBinPath.value} --issue -d ${domain} -d *.${domain} --dns dns_cf --keylength ec-384 --server letsencrypt ${options.force ? ['--force'] : []}`;

    if (exitCode === renewSkippedExitCode) {
        // Not --force: while the CA still holds the domain verified, acme.sh skips the DNS step, the only one that saves them.
        logger.info(`The certificate is not due for renewal; installing the existing one. The Cloudflare credentials given now were not saved; to replace the saved ones, edit CF_Token and CF_Zone_ID in ${paths.acmeBinPath.parent.join(`${domain}_ecc`, `${domain}.conf`).value}.`);
    } else if (exitCode !== 0) {
        throw new Error(`Certificate issuance failed; check the zone, and that the token can edit its DNS records. acme.sh output:\n${stdout}`);
    }

    // Where a server block includes its certificate from; only an nginx set up from this repository has it. Before --install-cert, which runs the reload command.
    if (await paths.nginx.sslsDir.exists()) {
        const sslConfig = paths.nginx.sslsDir.join(`${domain}.conf`);
        const template = await new Path(import.meta.dir, 'ssl.conf').readFile('utf8');
        await sslConfig.replaceFile(template.replaceAll('certs/domain/', `certs/${domain}/`), 0o644);
        logger.info(`Installed the nginx SSL config: ${sslConfig.value}`);
    } else {
        logger.info(`Skipped the nginx SSL config; ${paths.nginx.sslsDir.value} does not exist.`);
    }

    await run`${paths.acmeBinPath.value} --install-cert -d ${domain} --ecc --ca-file ${certDir.value}/chain.pem --cert-file ${certDir.value}/cert.pem --fullchain-file ${certDir.value}/fullchain.pem --key-file ${certDir.value}/key.pem --reloadcmd ${options.reloadCmd}`;
    logger.success(`Certificate installed for ${domain} in ${certDir.value}; acme.sh renews it.`);
}

function splitDomains(value: string) {
    return uniq(value.toLowerCase().split(/[\s,]+/).filter(Boolean));
}

assertRoot();
if (!await paths.acmeBinPath.exists()) throw new Error(`acme.sh is not installed at ${paths.acmeBinPath.value}; run scripts/install/acme.ts first.`);

const domains = splitDomains(await resolveValue({
    message: 'Domains (separated by spaces or commas)',
    validate: (value) => {
        const names = splitDomains(value);
        if (names.length === 0) return 'Expected domains such as example.com.';
        const invalid = names.filter((name) => !isDomain(name));
        return invalid.length > 0 ? `Not a domain such as example.com: ${invalid.join(', ')}.` : undefined;
    },
    value: options.domain?.join(' '),
}));

const givenZoneId = options.cfZoneId || process.env.CF_Zone_ID;
if (givenZoneId && domains.length > 1) throw new Error('--cf-zone-id and CF_Zone_ID are for a single domain; leave them out to have the zone of each looked up.');

const token = await resolveValue({
    env: 'CF_Token',
    message: 'Cloudflare API token (Zone.DNS edit)',
    secret: true,
});

// All before the first certificate, so that nothing is asked once issuing has started.
const zoneIds = new Map<string, string>();
for (const domain of domains) {
    zoneIds.set(
        domain,
        await resolveValue({
            message: `Cloudflare zone ID of ${domain} (not found with this token; check both)`,
            validate: (value) => /^[\da-f]{32}$/.test(value) ? undefined : 'Expected 32 hexadecimal characters.',
            value: givenZoneId || (await findCloudflareZone(token, domain))?.id,
        }),
    );
}

const failed: string[] = [];
for (const [domain, zoneId] of zoneIds) {
    try {
        await issueCertificate(domain, token, zoneId);
    } catch (error) {
        logger.error(`${domain}: ${(error as Error).message}`);
        failed.push(domain);
    }
}

if (failed.length > 0) throw new Error(`Failed for ${failed.join(', ')}; see the errors above.`);
