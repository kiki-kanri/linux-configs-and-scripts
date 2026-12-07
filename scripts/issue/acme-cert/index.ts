// Usage: sudo --preserve-env=CF_Token,CF_Account_ID,CF_Zone_ID scripts/kit/run.sh scripts/issue/acme-cert/index.ts [--domain <domain>] [--cf-account-id <id>] [--cf-zone-id <id>] [--reload-cmd <command>] [--force]

import { Command } from '@commander-js/extra-typings';
import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';
import { objectEntries } from 'ts-extras';

import * as paths from '../../constants/paths';
import { isDomain } from '../../libs/domain';
import { run } from '../../libs/exec';
import { replaceFile } from '../../libs/fs';
import { resolveValue } from '../../libs/prompt';
import { assertRoot } from '../../libs/system';

const renewSkippedExitCode = 2;
// Where a server block includes its certificate from; only an nginx set up from this repository has it.
const sslConfigDir = new Path('/etc/nginx/public/ssls');
const sslTemplatePath = new Path(import.meta.dir, 'ssl.conf');
const options = new Command()
    .description('Issues a wildcard certificate through Cloudflare DNS. The account ID, zone ID and token fall back to CF_Account_ID, CF_Zone_ID and CF_Token; what is still missing is prompted.')
    .option('-d, --domain <domain>', 'apex domain of the certificate')
    .option('--cf-account-id <id>', 'Cloudflare account ID')
    .option('--cf-zone-id <id>', 'Cloudflare zone ID of the domain')
    .option('--reload-cmd <command>', 'command acme.sh runs after installing or renewing the certificate', 'systemctl reload nginx')
    .option('-f, --force', 'issue even when the certificate is not due for renewal')
    .parse()
    .opts();

function validateCloudflareId(value: string) {
    return /^[\da-f]{32}$/.test(value) ? undefined : 'expected 32 hexadecimal characters';
}

assertRoot();
if (!await paths.acme.bin.exists()) throw new Error(`acme.sh is not installed at ${paths.acme.bin.value}; run scripts/install/acme.ts first.`);

const domain = (await resolveValue({
    message: 'Domain',
    validate: (value) => isDomain(value) ? undefined : 'expected a domain such as example.com',
    value: options.domain,
})).toLowerCase();

const cloudflareEnv = {
    CF_Account_ID: await resolveValue({
        env: 'CF_Account_ID',
        message: 'Cloudflare account ID',
        validate: validateCloudflareId,
        value: options.cfAccountId,
    }),
    CF_Token: await resolveValue({
        env: 'CF_Token',
        message: 'Cloudflare API token (Zone.DNS edit)',
        secret: true,
    }),
    CF_Zone_ID: await resolveValue({
        env: 'CF_Zone_ID',
        message: `Cloudflare zone ID of ${domain}`,
        validate: validateCloudflareId,
        value: options.cfZoneId,
    }),
};

const certDir = new Path('/etc/nginx/certs', domain, 'ecc');
await certDir.mkdir({ recursive: true });
await certDir.chmod(0o700);

logger.info(`Issuing an ECC-384 certificate for ${domain} and *.${domain}...`);
const { exitCode } = await run({
    env: cloudflareEnv,
    reject: false,
})`${paths.acme.bin.value} --issue -d ${domain} -d *.${domain} --dns dns_cf --keylength ec-384 --server letsencrypt ${options.force ? ['--force'] : []}`;

if (exitCode === renewSkippedExitCode) {
    // acme.sh saves the Cloudflare credentials only while issuing.
    logger.info('The certificate is not due for renewal; installing the existing one. The Cloudflare credentials given now were not saved; pass --force to reissue, which also stores them for renewals.');
} else if (exitCode !== 0) {
    throw new Error('Certificate issuance failed; check the zone, and that the token can edit its DNS records.');
}

// acme.sh runs the reload command inside --install-cert. nginx needs the domain include by then.
if (await sslConfigDir.exists()) {
    const sslConfig = sslConfigDir.join(`${domain}.conf`);
    const template = await sslTemplatePath.readFile('utf8');
    await replaceFile(sslConfig, template.replaceAll('certs/domain/', `certs/${domain}/`), 0o644);
    logger.info(`Installed the nginx SSL config: ${sslConfig.value}`);
} else {
    logger.info(`Skipped the nginx SSL config; ${sslConfigDir.value} does not exist.`);
}

logger.info(`Installing the certificate to ${certDir.value}...`);
const files = {
    'ca-file': certDir.join('chain.pem'),
    'cert-file': certDir.join('cert.pem'),
    'fullchain-file': certDir.join('fullchain.pem'),
    'key-file': certDir.join('key.pem'),
};

const fileOptions = objectEntries(files).flatMap(([option, path]) => [
    `--${option}`,
    path.value,
]);

await run`${paths.acme.bin.value} --install-cert -d ${domain} --ecc ${fileOptions} --reloadcmd ${options.reloadCmd}`;
await files['key-file'].chmod(0o600);
for (const [option, path] of objectEntries(files)) if (option !== 'key-file') await path.chmod(0o644);

logger.success(`Certificate installed for ${domain}: ${files['fullchain-file'].value}, ${files['key-file'].value}; acme.sh renews it.`);
