import {
    createPublicKey,
    generateKeyPairSync,
} from 'node:crypto';
import { once } from 'node:events';
import { createConnection } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';
import { cryptoSha256 } from '@kikiutils/shared/crypto-hash';
import { uniq } from 'es-toolkit';
import { execa } from 'execa';
import ipaddr from 'ipaddr.js';
import { objectEntries } from 'ts-extras';

import { isDomain } from '../domain';
import { run } from '../exec';
import {
    makeDirectory,
    replaceFile,
} from '../fs';

export interface DkimKey {
    domain: string;
    path: Path;
    selector: string;
}

const postfixDir = new Path('/etc/postfix');
export const mainCfPath = postfixDir.join('main.cf');
export const networksPath = postfixDir.join('allowed_networks');
export const domainsPath = postfixDir.join('allowed_sender_domains');
const senderAccessPath = postfixDir.join('sender_access');
const opendkimDir = new Path('/etc/opendkim');
export const relayConfPath = opendkimDir.join('relay.conf');
export const keysDir = opendkimDir.join('keys');
export const milterPort = 8891;

export async function applyRelay(hostname: string, action: 'reload-or-restart' | 'restart' = 'reload-or-restart') {
    const networks = await readNetworks();
    const domains = await readSenderDomains(hostname);
    if (domains.length === 0) logger.warn('No sender domains are allowed, so the relay rejects all mail; add one with add-domain.');

    const keys = await Array.fromAsync(domains, ensureDkimKey);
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
        await sleep(500);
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

export function assertDomain(value: string) {
    if (!isDomain(value)) throw new Error(`Invalid domain: ${value}.`);
}

// Postfix parses addresses with inet_pton, so leading zeros are rejected, and refuses CIDR entries with host bits set.
function assertNetwork(value: string) {
    const cidr = value.includes('/') ? value : `${value}/32`;
    if (!ipaddr.IPv4.isValidCIDRFourPartDecimal(cidr)) throw new Error(`Invalid IPv4 address or CIDR in ${networksPath.value}: ${value}.`);
    if (!cidr.startsWith(`${ipaddr.IPv4.networkAddressFromCIDR(cidr).toString()}/`)) throw new Error(`${value} in ${networksPath.value} has host bits set; use the network address.`);
}

export function assertSenderDomain(domain: string, hostname: string) {
    assertDomain(domain);
    if (domain === hostname) throw new Error(`The relay hostname ${hostname} cannot be used as a sender domain.`);
}

export async function canConnect(host: string, port: number, timeout: number) {
    const socket = createConnection({
        family: 4,
        host,
        port,
    });

    try {
        await once(socket, 'connect', { signal: AbortSignal.timeout(timeout) });
        return true;
    } catch {
        return false;
    } finally {
        socket.destroy();
    }
}

async function chown(owner: string, ...paths: Path[]) {
    await execa`chown ${owner} ${paths.map((path) => path.value)}`;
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

export async function findDkimKey(domain: string): Promise<DkimKey | undefined> {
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

export function getPostfixSettings(networks: string[]): Record<string, string> {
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

export async function getRelayHostname() {
    return (await postconf('-h', 'myhostname')).toLowerCase();
}

export async function listDkimKeyFiles(domain: string) {
    const dir = keysDir.join(domain);
    return await dir.exists() ? (await dir.readdir()).filter((name) => name.endsWith('.private')) : [];
}

export async function postconf(...args: string[]) {
    return (await execa`postconf ${args}`).stdout;
}

export async function readDkimPublicKey(key: DkimKey) {
    return createPublicKey(await key.path.readFile('utf8')).export({
        format: 'der',
        type: 'spki',
    }).toString('base64');
}

export async function readList(path: Path) {
    const entries = (await path.readFile('utf8'))
        .split('\n')
        .map((line) => line.replace(/#.*/, '').trim().toLowerCase())
        .filter(Boolean);

    return uniq(entries);
}

export async function readNetworks() {
    const networks = await readList(networksPath);
    if (networks.length === 0) throw new Error(`${networksPath.value} lists no networks; add the clients that send through this relay.`);
    networks.forEach(assertNetwork);
    return networks;
}

export async function readSenderDomains(hostname: string) {
    const domains = await readList(domainsPath);
    for (const domain of domains) assertSenderDomain(domain, hostname);
    return domains;
}

async function writeTable(path: Path, lines: string[], mode: number, owner: string) {
    await replaceFile(path, lines.map((line) => `${line}\n`).join(''), mode);
    await chown(owner, path);
}
