// Usage: sudo scripts/kit/run.sh scripts/service/mail-relay.ts <install|apply|add-domain|check>

import {
    resolve4,
    resolve6,
    resolveMx,
} from 'node:dns/promises';

import { Command } from '@commander-js/extra-typings';
import { run } from '@kikiutils/scripts-kit/exec';
import { updateTextFile } from '@kikiutils/scripts-kit/files';
import {
    installMissingPackages,
    setDebconfSelections,
} from '@kikiutils/scripts-kit/linux/apt';
import { logger } from '@kikiutils/scripts-kit/logger';
import { canConnect } from '@kikiutils/scripts-kit/net';
import {
    confirm,
    resolveValue,
} from '@kikiutils/scripts-kit/prompt';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';
import {
    difference,
    minBy,
} from 'es-toolkit';
import { execa } from 'execa';
import ipaddr from 'ipaddr.js';
import { objectKeys } from 'ts-extras';

import {
    listCloudflareRecords,
    replaceCloudflareRecords,
} from '../libs/cloudflare';
import { installConf } from '../libs/conf';
import {
    addSenderAddress,
    connectCloudflare,
    dmarcRecord,
    getDomainRecords,
    getRelayRecords,
    getSpfTerms,
    getTxtRecords,
    isDmarcRecord,
    logDnsRecords,
    mergeDmarcPolicy,
    mergeDomainRecords,
    offerApexBlock,
    parseTags,
    publishOnCloudflare,
} from '../libs/mail-relay/dns';
import {
    applyRelay,
    assertDomain,
    assertSenderDomain,
    domainsPath,
    findDkimKey,
    getPostfixSettings,
    getRelayHostname,
    keysDir,
    listDkimKeyFiles,
    mainCfPath,
    milterPort,
    networksPath,
    postconf,
    readNetworks,
    readSenderDomains,
    relayConfPath,
} from '../libs/mail-relay/relay';
import { markApplied } from '../libs/state';

async function addDomain(domain: string, newKey = false) {
    const hostname = await getRelayHostname();
    assertSenderDomain(domain, hostname);
    // Validate both lists first, so a typo fails before the domain is allowed or its key replaced.
    await readNetworks();
    const domains = await readSenderDomains(hostname);
    if (domains.includes(domain)) {
        logger.info(`${domain} is already allowed.`);
    } else {
        await updateTextFile(domainsPath, (config) => `${config}${config === '' || config.endsWith('\n') ? '' : '\n'}${domain}\n`);
        logger.info(`Allowed ${domain}.`);
    }

    let oldRecords: string[] = [];
    if (newKey) {
        // A signature made with the old key verifies for as long as its record is published. Named before the key is removed, so a run that fails later has still shown them.
        oldRecords = (await listDkimKeyFiles(domain)).map((file) => `${new Path(file).stem}._domainkey.${domain}`);
        if (oldRecords.length > 0) logger.warn(`Delete the old DKIM records once queued mail is delivered, or now if the key leaked: ${oldRecords.join(', ')}`);
        await keysDir.join(domain).remove();
    }

    // Also runs for an allowed domain, so a failed earlier run still gets its key.
    const key = (await applyRelay(hostname)).find((entry) => entry.domain === domain)!;
    const records = await getDomainRecords(key, hostname);
    logger.success(`${domain} is ready. Publish these records:`);
    logDnsRecords(records);
    const zone = await connectCloudflare(domain);
    if (!zone) return;
    await publishOnCloudflare(zone, await mergeDomainRecords(zone, records, hostname));
    for (const name of oldRecords) {
        if ((await listCloudflareRecords(zone, name, 'TXT')).length === 0) continue;
        const remove = await confirm({
            default: false,
            message: `Delete the old DKIM record ${name} now? Mail still queued with its signature then fails DKIM`,
        });

        if (!remove) continue;
        await replaceCloudflareRecords(
            zone,
            [
                {
                    contents: [],
                    name,
                    type: 'TXT',
                },
            ],
        );

        logger.info(`Deleted ${name}.`);
    }

    await addSenderAddress(zone, domain, hostname);
    if (domain !== zone.name) await offerApexBlock(zone);
}

async function check() {
    let failures = 0;
    const fail = (message: string) => {
        failures++;
        logger.error(message);
    };

    if (!await canConnect('127.0.0.1', milterPort, 1000, 4)) fail(`OpenDKIM is not listening on port ${milterPort}; check journalctl -u opendkim.`);
    // On Debian 12 and Ubuntu 24.04, where Postfix runs as postfix@-.service, the top-level postfix.service can remain active after that one stops.
    if ((await execa({ reject: false })`postfix status`).failed) fail('Postfix is not running; check journalctl -u \'postfix*\'.');

    const hostname = await getRelayHostname();
    const addresses = await resolve4(hostname).catch(() => []);
    if (addresses.length === 0) fail(`${hostname} has no A record.`);
    const relayTerms = await getSpfTerms(hostname);
    if (!relayTerms || !addresses.every((address) => relayTerms.includes(`ip4:${address}`) || relayTerms.includes(`ip4:${address}/32`))) {
        fail(`${hostname} needs one SPF record covering its A record, such as: ${getRelayRecords(hostname, addresses).at(-1)![2]}`);
    }

    for (const domain of await readSenderDomains(hostname)) {
        const key = await findDkimKey(domain);
        if (!key) {
            fail(`${domain} has no DKIM key; run apply.`);
            continue;
        }

        const [spf, dkim] = await getDomainRecords(key, hostname);
        const resolvable = await Promise.all([
            resolve4(domain),
            resolve6(domain),
            // A null MX (RFC 7505) declares that the domain sends no mail.
            resolveMx(domain).then((records) => records.filter((record) => record.exchange !== '')),
        ].map(async (lookup) => (await lookup.catch(() => [])).length > 0));

        if (!resolvable.includes(true)) fail(`${domain} needs an A, AAAA or MX record; receivers commonly reject sender domains without one.`);
        if (!(await getSpfTerms(domain))?.includes(`include:${hostname}`)) fail(`${domain} needs one SPF record including ${hostname}: ${spf[2]}`);
        // A selector must hold one record; verifiers may pick any of several.
        const records = await getTxtRecords(dkim[1]);
        const published = parseTags(records.length === 1 ? records[0]!.replaceAll(/\s+/g, '') : '');
        if (published.get('p') !== parseTags(dkim[2].replaceAll(/\s+/g, '')).get('p') || (published.get('k') ?? 'rsa') !== 'rsa') fail(`${dkim[1]} does not publish the signing key: ${dkim[2]}`);

        const dmarc = (await getTxtRecords(`_dmarc.${domain}`)).filter(isDmarcRecord);
        if (dmarc.length !== 1) fail(`_dmarc.${domain} needs one DMARC record: ${dmarcRecord}`);
        else if (mergeDmarcPolicy(dmarc[0]!) !== dmarc[0]) fail(`_dmarc.${domain} must be: ${mergeDmarcPolicy(dmarc[0]!)}`);
    }

    // Many providers block outbound port 25; without it, mail stays queued.
    const mx = minBy(await resolveMx('gmail.com').catch(() => []), (record) => record.priority);
    if (!mx) fail('Cannot resolve the MX records of gmail.com, so outbound port 25 was not tested; check DNS resolution.');
    // As postfix: security/blocklist.ts refuses these connections to every other user.
    else if ((await execa({ reject: false })`runuser -u postfix -- nc -4 -z -w 5 ${mx.exchange} 25`).failed) fail(`Cannot connect to ${mx.exchange}:25; outbound port 25 may be blocked.`);

    const unmanaged = difference(
        (await postconf('-n')).split('\n').map((line) => /^\S+/.exec(line)![0]),
        [
            'myhostname',
            ...objectKeys(getPostfixSettings([])),
        ],
    );

    if (unmanaged.length > 0) logger.info(`main.cf settings not managed by this script: ${unmanaged.join(', ')}.`);

    if (failures > 0) throw new Error(`${failures} ${failures === 1 ? 'check' : 'checks'} failed.`);
    logger.success('All checks passed.');
}

async function install(hostnameOption?: string) {
    const configuredHostname = await mainCfPath.exists() ? await postconf('-nh', 'myhostname') : '';
    const hostname = (hostnameOption ?? configuredHostname).toLowerCase();
    if (!hostname) throw new Error('Pass --hostname with the relay hostname on the first install.');
    assertDomain(hostname);
    if (await networksPath.exists()) await readNetworks();
    if (await domainsPath.exists()) await readSenderDomains(hostname);

    // Without this, the package would write its own main.cf for debconf's default mail type.
    await setDebconfSelections('postfix postfix/main_mailer_type select No configuration\n');
    await installMissingPackages([
        // For check.
        'netcat-openbsd',
        'opendkim',
        'postfix',
    ]);

    // security/blocklist.ts lets only the postfix user connect out on port 25, and reads its UID when the table loads.
    if (await new Path('/etc/systemd/system/nft-blocklist.service').exists()) await run`systemctl restart nft-blocklist.service`;

    // With "No configuration", unset settings keep Postfix's built-in defaults.
    if (!await mainCfPath.exists()) await mainCfPath.replaceFile('', 0o644);
    await postconf('-e', `myhostname=${hostname}`);
    await installConf('etc/postfix/smtp_header_checks', 0o644);
    await installConf('etc/opendkim/relay.conf', 0o644);
    await installConf('etc/systemd/system/opendkim.service.d/zz-postfix-relay.conf', 0o644);
    if (!await networksPath.exists()) {
        await networksPath.replaceFile(
            `# IPv4 addresses or CIDR ranges allowed to send through this relay, one per line.
# Run scripts/service/mail-relay.ts apply after editing.
127.0.0.0/8
`,
            0o644,
        );
    }

    if (!await domainsPath.exists()) {
        await domainsPath.replaceFile(
            `# Envelope sender (MAIL FROM) domains allowed to send, matched exactly, one per line. Each gets a DKIM key; with no domains the relay rejects all mail.
# Add with scripts/service/mail-relay.ts add-domain, or run apply after editing.
`,
            0o644,
        );
    }

    await run`systemctl daemon-reload`;
    // Restart OpenDKIM with the new socket once apply has written the tables the relay configuration opens, and Postfix because an earlier failed install can have left it on listeners that only a restart replaces.
    await applyRelay(hostname, 'restart');
    await run`systemctl --quiet enable opendkim postfix`;

    await markApplied();
    logger.success(`Relay installed as ${hostname}. Publish these records, using the public IPv4 that mail leaves from:`);
    logDnsRecords(getRelayRecords(hostname, await resolve4(hostname).catch(() => [])));
    const zone = await connectCloudflare(hostname);
    if (zone) {
        // DNS may answer through a proxied record or a wildcard, so the default only comes from the name's own DNS-only A record, and the operator confirms it.
        const address = await resolveValue({
            default: (await listCloudflareRecords(zone, hostname, 'A')).find((record) => !record.proxied)?.content,
            message: 'Public IPv4 that mail leaves from (Enter with no value to skip)',
            required: false,
            validate: (value) => ipaddr.IPv4.isValidFourPartDecimal(value) ? undefined : 'Expected an IPv4 address.',
        });

        if (address) await publishOnCloudflare(zone, getRelayRecords(hostname, [address]));
    }

    logger.info(`Allow clients in ${networksPath.value}, then add sender domains with add-domain.`);
}

const program = new Command()
    .description('Manages a send-only SMTP relay: clients in allowed_networks send on port 25, mail goes straight to each recipient\'s MX, and every allowed sender domain is signed with its own DKIM key. Each domain\'s SPF includes the relay hostname\'s record.')
    .hook(
        'preAction',
        async (_, actionCommand) => {
            assertRoot();
            if (actionCommand.name() !== 'install' && !await relayConfPath.exists()) throw new Error('The relay is not installed; run the install command first.');
        },
    );

program
    .command('install')
    .description('Installs Postfix and OpenDKIM as the relay, then applies the configuration.')
    .option('--hostname <name>', 'the HELO name; required on the first install')
    .action(async ({ hostname }) => await install(hostname));

program
    .command('apply')
    .description(`Regenerates the configuration from ${networksPath.value} and ${domainsPath.value}.`)
    .action(async () => {
        await applyRelay(await getRelayHostname());
        await markApplied();
        logger.success('Relay configuration applied.');
    });

program
    .command('add-domain')
    .description('Allows a sender domain, creates its DKIM key and prints its DNS records.')
    .argument('<domain>')
    .option('--new-key', 'replace the existing key at once; mail fails DKIM until the new record is published')
    .action(async (domain, { newKey }) => await addDomain(domain.toLowerCase(), newKey));

program.command('check').description('Verifies the services, the DNS records and outbound port 25.').action(check);
await program.parseAsync();
