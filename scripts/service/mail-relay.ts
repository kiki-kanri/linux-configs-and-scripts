// Usage: sudo scripts/kit/run.sh scripts/service/mail-relay.ts <command>
//   install [--hostname <name>]  Install Postfix and OpenDKIM as the relay, then apply. The hostname is the HELO name;
//                                it is required on the first install.
//   apply                        Regenerate the configuration from /etc/postfix/allowed_{networks,sender_domains}.
//   add-domain <domain> [--new-key]
//                                Allow a sender domain, create its DKIM key and print its DNS records. --new-key
//                                replaces the existing key at once; mail fails DKIM until the new record is published.
//   check                        Verify the services, the DNS records and outbound port 25.
// A send-only SMTP relay: clients in allowed_networks send on port 25, mail goes straight to each recipient's MX, and
// every allowed sender domain is signed with its own DKIM key. Each domain's SPF includes the relay hostname's record.

import {
    createPublicKey,
    generateKeyPairSync,
} from 'node:crypto';
import {
    resolve4,
    resolve6,
    resolveMx,
    resolveTxt,
} from 'node:dns/promises';
import {
    createConnection,
    isIPv4,
} from 'node:net';
import { parseArgs } from 'node:util';

import {
    confirm,
    input,
    password,
} from '@inquirer/prompts';
import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';
import { cryptoSha256 } from '@kikiutils/shared/crypto-hash';
import {
    minBy,
    uniq,
} from 'es-toolkit';
import { execa } from 'execa';
import {
    objectEntries,
    objectKeys,
} from 'ts-extras';

import { updateAptIndex } from '../libs/apt';
import type {
    CloudflareRecord,
    CloudflareZone,
    DnsRecordSet,
} from '../libs/cloudflare';
import {
    findCloudflareZone,
    findCloudflareZoneName,
    listCloudflareRecords,
    readTxtContent,
    replaceCloudflareRecords,
} from '../libs/cloudflare';
import { installConf } from '../libs/conf';
import { run } from '../libs/exec';
import {
    makeDirectory,
    replaceFile,
} from '../libs/fs';
import { assertRoot } from '../libs/system';

type DnsRecord = [type: DnsRecordSet['type'], name: string, value: string];
type DomainRecords = [spf: DnsRecord, dkim: DnsRecord, dmarc: DnsRecord];

interface DkimKey {
    domain: string;
    path: Path;
    selector: string;
}

const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
        'hostname': { type: 'string' },
        'new-key': { type: 'boolean' },
    },
});

const [command, argument] = positionals;

const postfixDir = new Path('/etc/postfix');
const mainCfPath = postfixDir.join('main.cf');
const networksPath = postfixDir.join('allowed_networks');
const domainsPath = postfixDir.join('allowed_sender_domains');
const senderAccessPath = postfixDir.join('sender_access');
const opendkimDir = new Path('/etc/opendkim');
const relayConfPath = opendkimDir.join('relay.conf');
const keysDir = opendkimDir.join('keys');
const milterPort = 8891;
const dmarcRecord = 'v=DMARC1; p=reject; adkim=s; aspf=s';
const noMailSpfRecord = 'v=spf1 -all';
const domainPattern = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

async function addDomain(domain: string) {
    const hostname = await getRelayHostname();
    assertSenderDomain(domain, hostname);
    // Validate both lists first, so a typo fails before the domain is allowed or its key replaced.
    await readNetworks();
    await readSenderDomains(hostname);
    if ((await readList(domainsPath)).includes(domain)) {
        logger.info(`${domain} is already allowed.`);
    } else {
        const config = await domainsPath.readFile('utf8');
        await replaceFile(domainsPath, `${config}${config === '' || config.endsWith('\n') ? '' : '\n'}${domain}\n`);
        logger.info(`Allowed ${domain}.`);
    }

    let oldRecords: string[] = [];
    if (values['new-key']) {
        // A signature made with the old key verifies for as long as its record is published. Named before the key is
        // removed, so a run that fails later has still shown them.
        oldRecords = (await listDkimKeyFiles(domain)).map((file) => `${new Path(file).stem}._domainkey.${domain}`);
        if (oldRecords.length > 0) logger.warn(`Delete the old DKIM records once queued mail is delivered, or now if the key leaked: ${oldRecords.join(', ')}`);
        await keysDir.join(domain).rm({
            force: true,
            recursive: true,
        });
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

async function addSenderAddress(zone: CloudflareZone, domain: string, hostname: string) {
    // A wildcard stops matching a name once it has records of its own, such as the TXT records just published, so only
    // the name's own records count.
    const addressTypes = [
        'A',
        'AAAA',
        'CNAME',
        'MX',
    ];

    if ((await listCloudflareRecords(zone, domain)).some((record) => addressTypes.includes(record.type))) return;
    const [address] = await resolve4(hostname).catch(() => []);
    if (!address) return;
    // It only has to resolve; unlike the relay hostname, nothing connects to it for mail.
    // TODO: a name that a wildcard A, CNAME or MX served before the TXT records were published now points at the relay
    // instead; copy the wildcard's records once a sender domain also hosts a site or receives mail.
    await replaceCloudflareRecords(
        zone,
        [
            {
                contents: [address],
                name: domain,
                proxied: true,
                type: 'A',
            },
        ],
    );

    logger.info(`${domain} had no address or MX record, which receivers commonly reject; added a proxied A record to ${address}.`);
}

async function applyRelay(hostname: string, action: 'reload-or-restart' | 'restart' = 'reload-or-restart') {
    const networks = await readNetworks();
    const domains = await readSenderDomains(hostname);
    if (domains.length === 0) logger.warn('No sender domains are allowed, so the relay rejects all mail; add one with add-domain.');

    const keys: DkimKey[] = [];
    for (const domain of domains) keys.push(await ensureDkimKey(domain));
    // Also repairs a key left root-owned by an interrupted run.
    if (keys.length > 0) await chown('opendkim:opendkim', ...keys.map((key) => key.path));
    await writeTable(senderAccessPath, domains.map((domain) => `${domain} OK`), 0o644, 'root:root');
    await writeTable(
        opendkimDir.join('KeyTable'),
        keys.map((key) => `${key.selector}._domainkey.${key.domain} ${key.domain}:${key.selector}:${key.path.value}`),
        0o640,
        'root:opendkim',
    );

    await writeTable(opendkimDir.join('SigningTable'), keys.map((key) => `*@${key.domain} ${key.selector}._domainkey.${key.domain}`), 0o640, 'root:opendkim');
    await writeTable(opendkimDir.join('TrustedHosts'), networks, 0o640, 'root:opendkim');

    await run`systemctl ${action} opendkim`;
    for (let attempt = 0; !await canConnect('127.0.0.1', milterPort, 500); attempt++) {
        if (attempt === 20) throw new Error(`OpenDKIM is not listening on port ${milterPort}; check journalctl -u opendkim.`);
        await Bun.sleep(500);
    }

    // main.cf goes last: new smtpd processes read it without a reload, so the sender map and the milter must be ready.
    const listenersBefore = await postconf('-h', 'inet_interfaces', 'inet_protocols');
    await postconf('-e', ...objectEntries(getPostfixSettings(networks)).map(([name, value]) => `${name}=${value}`));
    await run`postfix check`;
    // Listener changes take effect only on a restart.
    const postfixAction = await postconf('-h', 'inet_interfaces', 'inet_protocols') === listenersBefore ? action : 'restart';
    await run`systemctl ${postfixAction} postfix`;
    return keys;
}

function assertDomain(value: string) {
    if (value.length > 253 || !domainPattern.test(value)) throw new Error(`Invalid domain: ${value}.`);
}

// Postfix parses addresses with inet_pton, so leading zeros are rejected, and refuses CIDR entries with host bits set.
function assertNetwork(value: string) {
    const [
        address = '',
        prefixText = '32',
        ...rest
    ] = value.split('/');

    const prefix = Number(prefixText);
    if (rest.length > 0 || !isIPv4(address) || !/^\d{1,2}$/.test(prefixText) || prefix > 32) {
        throw new Error(`Invalid IPv4 address or CIDR in ${networksPath.value}: ${value}.`);
    }

    const number = address.split('.').reduce((total, part) => total * 256 + Number(part), 0);
    if (number % 2 ** (32 - prefix) !== 0) throw new Error(`${value} in ${networksPath.value} has host bits set; use the network address.`);
}

function assertSenderDomain(domain: string, hostname: string) {
    assertDomain(domain);
    if (domain === hostname) throw new Error(`The relay hostname ${hostname} cannot be used as a sender domain.`);
}

async function canConnect(host: string, port: number, timeout: number) {
    return await new Promise<boolean>((resolve) => {
        const socket = createConnection({
            family: 4,
            host,
            port,
            timeout,
        });

        const finish = (connected: boolean) => {
            socket.destroy();
            resolve(connected);
        };

        socket.once('connect', () => finish(true));
        socket.once('error', () => finish(false));
        socket.once('timeout', () => finish(false));
    });
}

async function check() {
    let failures = 0;
    const fail = (message: string) => {
        failures++;
        logger.error(message);
    };

    if (!await canConnect('127.0.0.1', milterPort, 1000)) fail(`OpenDKIM is not listening on port ${milterPort}; check journalctl -u opendkim.`);
    // On Debian the top-level postfix.service can remain active after the mail instance stops.
    if ((await execa({ reject: false })`postfix status`).failed) fail('postfix is not running.');

    const hostname = await getRelayHostname();
    const addresses = await resolve4(hostname).catch(() => []);
    const relayRecords = getRelayRecords(hostname, addresses);
    if (addresses.length === 0) fail(`${hostname} has no A record.`);
    const relayTerms = await getSpfTerms(hostname);
    if (!relayTerms || !addresses.every((address) => relayTerms.includes(`ip4:${address}`) || relayTerms.includes(`ip4:${address}/32`))) {
        fail(`${hostname} needs one SPF record covering its A record, such as: ${relayRecords.at(-1)![2]}`);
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
        // Bun returns each string of a multi-string TXT record as a separate record (oven-sh/bun#44692). A selector holds
        // one record, so its strings are joined back.
        const published = parseTags((await getTxtRecords(dkim[1])).join('').replaceAll(/\s+/g, ''));
        if (published.get('p') !== parseTags(dkim[2].replaceAll(/\s+/g, '')).get('p') || (published.get('k') ?? 'rsa') !== 'rsa') fail(`${dkim[1]} does not publish the signing key: ${dkim[2]}`);

        const dmarc = (await getTxtRecords(`_dmarc.${domain}`)).filter((record) => record.startsWith('v=DMARC1'));
        if (dmarc.length !== 1) fail(`_dmarc.${domain} needs one DMARC record: ${dmarcRecord}`);
        else if (mergeDmarcPolicy(dmarc[0]!) !== dmarc[0]) fail(`_dmarc.${domain} must be: ${dmarcRecord}`);
    }

    // Many providers block outbound port 25; without it, mail stays queued.
    const mx = minBy(await resolveMx('gmail.com').catch(() => []), (record) => record.priority);
    if (!mx) fail('Cannot resolve the MX records of gmail.com, so outbound port 25 was not tested; check DNS resolution.');
    else if (!await canConnect(mx.exchange, 25, 5000)) fail(`Cannot connect to ${mx.exchange}:25; outbound port 25 may be blocked.`);

    const managed = new Set([
        'myhostname',
        ...objectKeys(getPostfixSettings([])),
    ]);

    const unmanaged = (await postconf('-n')).split('\n').map((line) => /^\S+/.exec(line)![0]).filter((name) => !managed.has(name));
    if (unmanaged.length > 0) logger.info(`main.cf settings not managed by this script: ${unmanaged.join(', ')}.`);

    if (failures > 0) throw new Error(`${failures} checks failed.`);
    logger.success('All checks passed.');
}

async function chown(owner: string, ...paths: Path[]) {
    await execa`chown ${owner} ${paths.map((path) => path.value)}`;
}

async function connectCloudflare(name: string): Promise<CloudflareZone | undefined> {
    if (!process.stdin.isTTY) return;
    const zoneName = await findCloudflareZoneName(name);
    if (!zoneName) return;
    const token = process.env.CF_Token || await password({
        mask: true,
        message: `${zoneName} is on Cloudflare. API token with DNS Edit to publish the records (Enter to skip)`,
    });

    if (!token) return;
    const zone = await findCloudflareZone(token, name);
    if (zone) return zone;
    const id = await input({ message: `Zone ID for ${name}; the token cannot list zones (Enter to skip)` });
    if (!id) return;
    return {
        id,
        name: zoneName,
        token,
    };
}

async function ensureDkimKey(domain: string): Promise<DkimKey> {
    const existing = await findDkimKey(domain);
    if (existing) return existing;

    logger.info(`Generating the DKIM key for ${domain}...`);
    const { privateKey, publicKey } = generateKeyPairSync(
        'rsa',
        {
            modulusLength: 2048,
            privateKeyEncoding: {
                format: 'pem',
                type: 'pkcs8',
            },
            publicKeyEncoding: {
                format: 'der',
                type: 'spki',
            },
        },
    );

    // A selector derived from the key gives a replacement key a new DNS name, so no resolver serves the old key cached
    // under it.
    const selector = `k${cryptoSha256(publicKey).slice(0, 8)}`;
    const dir = keysDir.join(domain);
    const path = dir.join(`${selector}.private`);
    await makeDirectory(dir, 0o750);

    // Root keeps the directories, so OpenDKIM cannot redirect a path that root later changes ownership through.
    await chown('root:opendkim', keysDir, dir);
    await replaceFile(path, privateKey, 0o600);
    return {
        domain,
        path,
        selector,
    };
}

async function findDkimKey(domain: string): Promise<DkimKey | undefined> {
    const dir = keysDir.join(domain);
    const keys = await listDkimKeyFiles(domain);
    if (keys.length > 1) throw new Error(`${dir.value} holds several DKIM keys (${keys.join(', ')}); keep only the one published in DNS.`);
    if (!keys[0]) return;
    return {
        domain,
        path: dir.join(keys[0]),
        selector: new Path(keys[0]).stem,
    };
}

async function getDomainRecords(key: DkimKey, hostname: string): Promise<DomainRecords> {
    return [
        [
            'TXT',
            key.domain,
            `v=spf1 include:${hostname} -all`,
        ],
        [
            'TXT',
            `${key.selector}._domainkey.${key.domain}`,
            `v=DKIM1; k=rsa; p=${await readDkimPublicKey(key)}`,
        ],
        [
            'TXT',
            `_dmarc.${key.domain}`,
            dmarcRecord,
        ],
    ];
}

function getPostfixSettings(networks: string[]): Record<string, string> {
    return {
        compatibility_level: '3.6',
        myorigin: '$myhostname',
        smtpd_banner: '$myhostname ESMTP',
        // Who may connect is up to the firewall; mynetworks decides who may send.
        inet_interfaces: 'all',
        // Mail sent over IPv6 would leave from an address outside the relay's SPF record.
        inet_protocols: 'ipv4',
        relayhost: '',
        // No inbound or local delivery.
        mydestination: '$myhostname, localhost',
        local_transport: 'discard:',
        local_recipient_maps: '',
        alias_maps: '',
        alias_database: '',
        relay_domains: '',
        // Local sendmail(1) submissions (cron, system notifications) are refused.
        authorized_submit_users: '',
        mynetworks: networks.join(' '),
        smtpd_client_restrictions: 'permit_mynetworks, reject',
        smtpd_relay_restrictions: 'permit_mynetworks, reject',
        smtpd_sender_restrictions: `check_sender_access texthash:${senderAccessPath.value}, reject`,
        // Sender domains match exactly; subdomains must be listed separately.
        parent_domain_matches_subdomains: '',
        smtpd_data_restrictions: 'reject_unauth_pipelining',
        smtpd_helo_required: 'yes',
        disable_vrfy_command: 'yes',
        message_size_limit: '26214400',
        // Clients are LAN services; a self-signed certificate would make clients such as Nodemailer fail STARTTLS
        // verification by default.
        smtpd_tls_security_level: 'none',
        smtputf8_enable: 'no',
        smtp_tls_security_level: 'may',
        smtp_tls_CApath: '/etc/ssl/certs',
        smtp_tls_loglevel: '1',
        smtp_destination_concurrency_limit: '5',
        smtp_header_checks: 'regexp:/etc/postfix/smtp_header_checks',
        maximal_queue_lifetime: '1d',
        bounce_queue_lifetime: '1h',
        delay_warning_time: '0',
        smtpd_milters: `inet:127.0.0.1:${milterPort}`,
        // Ask the SMTP client to retry if OpenDKIM is down.
        milter_default_action: 'tempfail',
        // Converting 8-bit bodies for a server without 8BITMIME would break the DKIM body hash.
        disable_mime_output_conversion: 'yes',
    };
}

async function getRelayHostname() {
    return (await postconf('-h', 'myhostname')).toLowerCase();
}

function getRelayRecords(hostname: string, addresses: string[]): DnsRecord[] {
    const shown = addresses.length > 0 ? addresses : ['<public IPv4>'];
    return [
        ...shown.map((address): DnsRecord => [
            'A',
            hostname,
            address,
        ]),
        [
            'TXT',
            hostname,
            `v=spf1 ${shown.map((address) => `ip4:${address}`).join(' ')} -all`,
        ],
    ];
}

/** The terms of the name's only SPF record before its all mechanism, or undefined without exactly one record. */
async function getSpfTerms(name: string) {
    const records = (await getTxtRecords(name)).filter((record) => /^v=spf1(?: |$)/i.test(record));
    if (records.length !== 1) return;
    const terms: string[] = [];
    for (const term of records[0]!.toLowerCase().split(/\s+/).slice(1)) {
        if (/^[+?~-]?all$/.test(term)) break;
        terms.push(term.replace(/^\+/, ''));
    }

    return terms;
}

async function getTxtRecords(name: string) {
    const records = await resolveTxt(name).catch(() => []);
    return records.map((chunks) => chunks.join(''));
}

async function install() {
    const configuredHostname = await mainCfPath.exists() ? await postconf('-nh', 'myhostname') : '';
    const hostname = (values.hostname ?? configuredHostname).toLowerCase();
    if (!hostname) throw new Error('Pass --hostname with the relay hostname on the first install.');
    assertDomain(hostname);
    if (await networksPath.exists()) await readNetworks();
    if (await domainsPath.exists()) await readSenderDomains(hostname);

    logger.info('Installing Postfix and OpenDKIM...');
    // Without this, the package would write its own main.cf for a mail type chosen interactively.
    await execa({ input: 'postfix postfix/main_mailer_type select No configuration\n' })`debconf-set-selections`;
    await updateAptIndex();
    await run({ env: { DEBIAN_FRONTEND: 'noninteractive' } })`apt-get install -y --no-install-recommends opendkim postfix`;

    // With "No configuration", unset settings keep Postfix's built-in defaults.
    if (!await mainCfPath.exists()) await replaceFile(mainCfPath, '', 0o644);
    await postconf('-e', `myhostname=${hostname}`);
    await installConf('etc/postfix/smtp_header_checks', 0o644);
    await installConf(relayConfPath.value.slice(1), 0o644);
    await installConf('etc/systemd/system/opendkim.service.d/zz-postfix-relay.conf', 0o644);
    if (!await networksPath.exists()) {
        await replaceFile(
            networksPath,
            `# IPv4 addresses or CIDR ranges allowed to send through this relay, one per line.
# Run scripts/service/mail-relay.ts apply after editing.
127.0.0.0/8
`,
            0o644,
        );
    }

    if (!await domainsPath.exists()) {
        await replaceFile(
            domainsPath,
            `# Envelope sender (MAIL FROM) domains allowed to send, matched exactly, one per line. Each gets a DKIM key; with no
# domains the relay rejects all mail. Add with scripts/service/mail-relay.ts add-domain, or run apply after editing.
`,
            0o644,
        );
    }

    await run`systemctl daemon-reload`;
    // Restart OpenDKIM with the new socket once apply has written the tables the relay configuration opens, and
    // Postfix because an earlier failed install can have left it on listeners that only a restart replaces.
    await applyRelay(hostname, 'restart');
    // Enabled only now: after a failed first install, Postfix would boot with its defaults and no sender restriction.
    await run`systemctl enable opendkim postfix`;

    logger.success(`Relay installed as ${hostname}. Publish these records, using the public IPv4 that mail leaves from:`);
    logDnsRecords(getRelayRecords(hostname, await resolve4(hostname).catch(() => [])));
    const zone = await connectCloudflare(hostname);
    if (zone) {
        // DNS may answer through a proxied record or a wildcard, so the default only comes from the name's own DNS-only
        // A record, and the operator confirms it.
        const address = await input({
            default: (await listCloudflareRecords(zone, hostname, 'A')).find((record) => !record.proxied)?.content,
            message: 'Public IPv4 that mail leaves from (Enter with no value to skip)',
            validate: (value) => !value || isIPv4(value) || 'Expected an IPv4 address',
        });

        if (address) await publishOnCloudflare(zone, getRelayRecords(hostname, [address]));
    }

    logger.info(`Allow clients in ${networksPath.value}, then add sender domains with add-domain.`);
}

async function listDkimKeyFiles(domain: string) {
    const dir = keysDir.join(domain);
    return await dir.exists() ? (await dir.readdir()).filter((name) => name.endsWith('.private')) : [];
}

function logDnsRecords(records: DnsRecord[]) {
    const nameWidth = Math.max(...records.map(([, name]) => name.length));
    for (const [
        type,
        name,
        value,
    ] of records) logger.info(`${type.padEnd(4)} ${name.padEnd(nameWidth)}  ${value}`);
}

/** Keeps the record's other tags, such as the report addresses; a record that already has the policy is returned as is. */
function mergeDmarcPolicy(record: string) {
    const tags = parseTags(record);
    if (tags.get('p') === 'reject' && tags.get('adkim') === 's' && tags.get('aspf') === 's') return record;
    for (const tag of [
        'v',
        'p',
        'adkim',
        'aspf',
    ]) tags.delete(tag);

    return [
        'v=DMARC1',
        'p=reject',
        ...[...tags].map(([tag, value]) => `${tag}=${value}`),
        'adkim=s',
        'aspf=s',
    ].join('; ');
}

/**
 * A sender domain's SPF and DMARC records may already serve other senders, so the relay is merged into them instead of
 * replacing them. Changing or adding the DMARC policy of a domain with other senders is the operator's call.
 */
async function mergeDomainRecords(
    zone: CloudflareZone,
    [
        spf,
        dkim,
        dmarc]:
    DomainRecords,
    hostname: string,
) {
    const domain = spf[1];
    const records: DnsRecord[] = [dkim];
    const domainRecords = await listCloudflareRecords(zone, domain);
    const spfRecords = domainRecords.filter((record) => record.type === 'TXT').map((record) => readTxtContent(record.content)).filter((content) => /^v=spf1(?: |$)/i.test(content));
    if (spfRecords.length > 1) logger.warn(`${domain} has several SPF records, which receivers reject; merge them into one that includes ${hostname}.`);
    else {
        const merged = spfRecords[0] ? mergeSpfInclude(spfRecords[0], hostname) : spf[2];
        if (merged !== spfRecords[0]) {
            records.push([
                'TXT',
                domain,
                merged,
            ]);
        }
    }

    const dmarcRecords = (await listCloudflareRecords(zone, dmarc[1], 'TXT')).map((record) => readTxtContent(record.content)).filter((content) => /^v=DMARC1/i.test(content));
    if (dmarcRecords.length > 1) {
        logger.warn(`${dmarc[1]} has several DMARC records, which receivers ignore; keep one: ${dmarc[2]}`);
        return records;
    }

    const [current] = dmarcRecords;
    const merged = current ? mergeDmarcPolicy(current) : dmarc[2];
    const hasOtherSenders = spfRecords.some((record) => record !== spf[2]) || domainRecords.some((record) => record.type === 'MX' && record.content !== '.');
    if (merged === current) return records;
    const publish = (!current && !hasOtherSenders) || await confirm({
        default: false,
        message: `${domain} ${current ? `publishes the DMARC record "${current}"` : 'has an MX record or other SPF senders, and no DMARC record'}. Publish "${merged}"? Mail from its other senders is then rejected unless it passes strict SPF or DKIM alignment`,
    });

    if (publish) {
        records.push([
            'TXT',
            dmarc[1],
            merged,
        ]);
    } else logger.warn(`Left ${dmarc[1]} unchanged; check fails until it publishes: ${merged}`);

    return records;
}

// SPF's limit of 10 DNS lookups is not counted; an existing record close to it needs the operator's review.
function mergeSpfInclude(record: string, hostname: string) {
    const terms = record.split(/\s+/);
    const allIndex = terms.findIndex((term) => /^(?:[+?~-]?all|redirect=.*)$/i.test(term));
    const end = allIndex === -1 ? terms.length : allIndex;
    // An include after the all mechanism is never evaluated.
    if (terms.slice(0, end).some((term) => term.replace(/^\+/, '').toLowerCase() === `include:${hostname}`)) return record;
    terms.splice(end, 0, `include:${hostname}`);
    return terms.join(' ');
}

/**
 * Offers to publish a no-mail SPF record and the DMARC policy for the zone apex, so mail spoofing it is rejected while
 * the senders use subdomains. Nothing is removed; an apex that handles its own mail is left alone.
 */
async function offerApexBlock(zone: CloudflareZone) {
    // The zone's current records, not a resolver's possibly cached or failed answer, decide what may be replaced.
    const apex = zone.name;
    const apexRecords = await listCloudflareRecords(zone, apex);
    const spf = apexRecords.filter((record) => record.type === 'TXT' && /^v=spf1/i.test(readTxtContent(record.content)));
    const dmarc = (await listCloudflareRecords(zone, `_dmarc.${apex}`, 'TXT')).filter((record) => /^v=DMARC1/i.test(readTxtContent(record.content)));
    const isBlocked = (records: CloudflareRecord[], value: string) => records.length === 1 && readTxtContent(records[0]!.content) === value;
    if (isBlocked(spf, noMailSpfRecord) && isBlocked(dmarc, dmarcRecord)) return;
    if (apexRecords.some((record) => record.type === 'MX' && record.content !== '.') || spf.some((record) => readTxtContent(record.content) !== noMailSpfRecord)) {
        logger.info(`${apex} has MX or SPF records of its own mail, so blocking mail sent as it is not offered.`);
        return;
    }

    const block = await confirm({
        default: false,
        message: `Block mail sent as @${apex}? Publishes "${noMailSpfRecord}" and, at _dmarc.${apex}, "${dmarcRecord}", which subdomains without their own DMARC record inherit`,
    });

    if (!block) return;
    await replaceCloudflareRecords(
        zone,
        [
            {
                contentPrefix: 'v=spf1',
                contents: [noMailSpfRecord],
                name: apex,
                type: 'TXT',
            },
            {
                contentPrefix: 'v=DMARC1',
                contents: [dmarcRecord],
                name: `_dmarc.${apex}`,
                type: 'TXT',
            },
        ],
    );

    logger.success(`${apex} publishes "${noMailSpfRecord}" and _dmarc.${apex} publishes "${dmarcRecord}".`);
}

function parseTags(record: string) {
    const tags = new Map<string, string>();
    for (const tag of record.split(';')) {
        const equals = tag.indexOf('=');
        if (equals !== -1) tags.set(tag.slice(0, equals).trim(), tag.slice(equals + 1).trim());
    }

    return tags;
}

async function postconf(...args: string[]) {
    return (await execa`postconf ${args}`).stdout;
}

async function publishOnCloudflare(zone: CloudflareZone, records: DnsRecord[]) {
    const sets: DnsRecordSet[] = [];
    for (const [
        type,
        name,
        value,
    ] of records) {
        const set = sets.find((entry) => entry.type === type && entry.name === name);
        if (set) set.contents.push(value);
        else {
            sets.push({
                // Other TXT records on the same name, such as site verifications, are left alone.
                contentPrefix: /^v=[^;\s]+/i.exec(value)?.[0],
                contents: [value],
                name,
                type,
            });
        }
    }

    await replaceCloudflareRecords(zone, sets);
    logger.success(`Published the records on Cloudflare (${zone.name}); run check once they resolve.`);
}

async function readDkimPublicKey(key: DkimKey) {
    return createPublicKey(await key.path.readFile('utf8')).export({
        format: 'der',
        type: 'spki',
    }).toString('base64');
}

async function readList(path: Path) {
    const entries = (await path.readFile('utf8'))
        .split('\n')
        .map((line) => line.replace(/#.*/, '').trim().toLowerCase())
        .filter(Boolean);

    return uniq(entries);
}

async function readNetworks() {
    const networks = await readList(networksPath);
    if (networks.length === 0) throw new Error(`${networksPath.value} lists no networks; add the clients that send through this relay.`);
    networks.forEach(assertNetwork);
    return networks;
}

async function readSenderDomains(hostname: string) {
    const domains = await readList(domainsPath);
    for (const domain of domains) assertSenderDomain(domain, hostname);
    return domains;
}

async function writeTable(path: Path, lines: string[], mode: number, owner: string) {
    await replaceFile(path, lines.map((line) => `${line}\n`).join(''), mode);
    await chown(owner, path);
}

assertRoot();
if (command !== 'install' && !await relayConfPath.exists()) throw new Error('The relay is not installed; run the install command first.');
switch (command) {
    case 'add-domain':
        if (!argument) throw new Error('Usage: mail-relay.ts add-domain <domain>.');
        await addDomain(argument.toLowerCase());
        break;
    case 'apply':
        await applyRelay(await getRelayHostname());
        logger.success('Relay configuration applied.');
        break;
    case 'check':
        await check();
        break;
    case 'install':
        await install();
        break;
    default:
        throw new Error('Usage: mail-relay.ts <install|apply|add-domain|check>; see the header of this script.');
}
