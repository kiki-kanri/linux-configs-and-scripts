// Usage: sudo [CF_Token=...] scripts/kit/run.sh scripts/issue/acme-cert.ts [--domain <domain>] [--cf-account-id <id>]
//            [--cf-zone-id <id>] [--cert-dir <dir>] [--reload-cmd <command>] [--force]
// Issues an ECC-384 certificate for <domain> and *.<domain> through Cloudflare DNS with root's acme.sh, then installs it
// for nginx. Missing values are prompted for on a TTY; the token is only read from CF_Token or the prompt.

import { parseArgs } from 'node:util';

import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';
import { objectEntries } from 'ts-extras';

import { replaceFile } from '../libs/fs';
import { resolveValue } from '../libs/prompt';
import { assertRoot } from '../libs/system';

// acme.sh --issue returns this when the certificate is not due for renewal.
const renewSkippedExitCode = 2;

const { values } = parseArgs({
    options: {
        'cert-dir': {
            default: '/etc/nginx/certs',
            type: 'string',
        },
        'cf-account-id': { type: 'string' },
        'cf-zone-id': { type: 'string' },
        'domain': {
            short: 'd',
            type: 'string',
        },
        'force': {
            short: 'f',
            type: 'boolean',
        },
        'reload-cmd': {
            default: 'systemctl reload nginx',
            type: 'string',
        },
    },
});

assertRoot();
const acmeBin = new Path('/root/.acme.sh/acme.sh');
if (!await acmeBin.exists()) {
    throw new Error(`acme.sh is not installed at ${acmeBin.value}; run scripts/install/acme.ts first.`);
}

const cloudflareId = (value: string) => /^[\da-f]{32}$/.test(value) ? undefined : 'expected 32 hexadecimal characters';
const domain = (await resolveValue({
    message: 'Domain',
    validate: (value) => /^(?:[\da-z](?:[\da-z-]{0,61}[\da-z])?\.)+[\da-z-]{2,63}$/i.test(value) ? undefined : 'expected a domain such as example.com',
    value: values.domain,
})).toLowerCase();

const cloudflareEnv = {
    CF_Account_ID: await resolveValue({
        env: 'CF_Account_ID',
        message: 'Cloudflare account ID',
        validate: cloudflareId,
        value: values['cf-account-id'],
    }),
    CF_Token: await resolveValue({
        env: 'CF_Token',
        message: 'Cloudflare API token (Zone.DNS edit)',
        secret: true,
    }),
    CF_Zone_ID: await resolveValue({
        env: 'CF_Zone_ID',
        message: `Cloudflare zone ID of ${domain}`,
        validate: cloudflareId,
        value: values['cf-zone-id'],
    }),
};

const certDir = new Path(values['cert-dir'], domain, 'ecc');
await certDir.mkdir({ recursive: true });
await certDir.chmod(0o700);

logger.info(`Issuing an ECC-384 certificate for ${domain} and *.${domain}...`);
const { exitCode } = await execa(
    acmeBin.value,
    [
        '--issue',
        '-d',
        domain,
        '-d',
        `*.${domain}`,
        '--dns',
        'dns_cf',
        '--keylength',
        'ec-384',
        '--server',
        'letsencrypt',
        ...values.force ? ['--force'] : [],
    ],
    {
        env: cloudflareEnv,
        reject: false,
        stdio: 'inherit',
    },
);

if (exitCode === renewSkippedExitCode) {
    logger.info('The certificate is not due for renewal; installing the existing one. Pass --force to reissue.');
} else if (exitCode !== 0) {
    throw new Error('Certificate issuance failed; check the zone, and that the token can edit its DNS records.');
}

logger.info(`Installing the certificate to ${certDir.value}...`);
const files = {
    'ca-file': certDir.join('chain.pem'),
    'cert-file': certDir.join('cert.pem'),
    'fullchain-file': certDir.join('fullchain.pem'),
    'key-file': certDir.join('key.pem'),
};

await execa(
    acmeBin.value,
    [
        '--install-cert',
        '-d',
        domain,
        '--ecc',
        ...objectEntries(files).flatMap(([option, path]) => [
            `--${option}`,
            path.value,
        ]),
        '--reloadcmd',
        values['reload-cmd'],
    ],
    { stdio: 'inherit' },
);

await files['key-file'].chmod(0o600);
for (const file of [
    files['ca-file'],
    files['cert-file'],
    files['fullchain-file'],
]) await file.chmod(0o644);

// Site configs include public/ssls/<domain>.conf, generated from the template that points at certs/domain/.
const sslTemplate = new Path('/etc/nginx/public/ssls/example.conf');
if (await sslTemplate.exists()) {
    const sslConfig = sslTemplate.withName(`${domain}.conf`);
    const template = await sslTemplate.readFile('utf8');
    await replaceFile(sslConfig, template.replaceAll('certs/domain/', `certs/${domain}/`), 0o644);
    logger.info(`Installed the nginx SSL config: ${sslConfig.value}`);
} else {
    logger.info(`Skipped the nginx SSL config; template not found: ${sslTemplate.value}`);
}

logger.success(`Certificate installed for ${domain}: ${files['fullchain-file'].value}, ${files['key-file'].value}; acme.sh renews it.`);
