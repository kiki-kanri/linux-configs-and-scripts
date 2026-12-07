import {
    resolve4,
    resolveTxt,
} from 'node:dns/promises';

import {
    confirm,
    input,
    password,
} from '@inquirer/prompts';
import { logger } from '@kikiutils/scripts-kit/logger';
import {
    groupBy,
    takeWhile,
} from 'es-toolkit';
import { objectValues } from 'ts-extras';

import type {
    CloudflareRecord,
    CloudflareZone,
    DnsRecordSet,
} from '../cloudflare';
import {
    findCloudflareZone,
    findCloudflareZoneName,
    listCloudflareRecords,
    readTxtContent,
    replaceCloudflareRecords,
} from '../cloudflare';

import type { DkimKey } from './relay';
import { readDkimPublicKey } from './relay';

type DnsRecord = [type: DnsRecordSet['type'], name: string, value: string];
type DomainRecords = [spf: DnsRecord, dkim: DnsRecord, dmarc: DnsRecord];

export const dmarcRecord = 'v=DMARC1; p=reject; adkim=s; aspf=s';
const noMailSpfRecord = 'v=spf1 -all';

export async function addSenderAddress(zone: CloudflareZone, domain: string, hostname: string) {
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

export async function connectCloudflare(name: string): Promise<CloudflareZone | undefined> {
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
    const id = await input({ message: `Zone ID of ${name}; the token cannot list zones (Enter to skip)` });
    if (!id) return;
    return {
        id,
        name: zoneName,
        token,
    };
}

export async function getDomainRecords(key: DkimKey, hostname: string): Promise<DomainRecords> {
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

export function getRelayRecords(hostname: string, addresses: string[]): DnsRecord[] {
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
export async function getSpfTerms(name: string) {
    const records = (await getTxtRecords(name)).filter(isSpfRecord);
    if (records.length !== 1) return;
    const terms = records[0]!.toLowerCase().split(/\s+/).slice(1);
    return takeWhile(terms, (term) => !/^[+?~-]?all$/.test(term)).map((term) => term.replace(/^\+/, ''));
}

export async function getTxtRecords(name: string) {
    const records = await resolveTxt(name).catch(() => []);
    return records.map((chunks) => chunks.join(''));
}

/** The version value is case-sensitive; receivers ignore a record with any other. */
export function isDmarcRecord(content: string) {
    return /^v=DMARC1(?:[;\s]|$)/.test(content);
}

function isRealMx(record: CloudflareRecord) {
    return record.type === 'MX' && record.content !== '.';
}

function isSpfRecord(content: string) {
    return /^v=spf1(?: |$)/i.test(content);
}

export function logDnsRecords(records: DnsRecord[]) {
    const nameWidth = Math.max(...records.map(([, name]) => name.length));
    for (const [
        type,
        name,
        value,
    ] of records) logger.info(`${type.padEnd(4)} ${name.padEnd(nameWidth)}  ${value}`);
}

/** Keeps the record's other tags, such as the report addresses; a record that already has the policy is returned as is. */
export function mergeDmarcPolicy(record: string) {
    const tags = parseTags(record);
    // t=y (test mode) and pct below 100 would have receivers apply less than reject.
    if (tags.get('p') === 'reject' && tags.get('adkim') === 's' && tags.get('aspf') === 's' && !tags.has('t') && !tags.has('pct')) return record;
    for (const tag of [
        'v',
        'p',
        'adkim',
        'aspf',
        'pct',
        't',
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
export async function mergeDomainRecords(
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
    const spfRecords = domainRecords.filter((record) => record.type === 'TXT').map((record) => readTxtContent(record.content)).filter(isSpfRecord);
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

    const dmarcRecords = (await listCloudflareRecords(zone, dmarc[1], 'TXT')).map((record) => readTxtContent(record.content)).filter(isDmarcRecord);
    if (dmarcRecords.length > 1) {
        logger.warn(`${dmarc[1]} has several DMARC records, which receivers ignore; keep one: ${dmarc[2]}`);
        return records;
    }

    const [current] = dmarcRecords;
    const merged = current ? mergeDmarcPolicy(current) : dmarc[2];
    if (merged === current) return records;
    const hasOtherSenders = spfRecords.some((record) => record !== spf[2]) || domainRecords.some(isRealMx);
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
export async function offerApexBlock(zone: CloudflareZone) {
    // The zone's current records, not a resolver's possibly cached or failed answer, decide what may be replaced.
    const apex = zone.name;
    const apexRecords = await listCloudflareRecords(zone, apex);
    const spf = apexRecords.filter((record) => record.type === 'TXT' && isSpfRecord(readTxtContent(record.content)));
    const dmarc = (await listCloudflareRecords(zone, `_dmarc.${apex}`, 'TXT')).filter((record) => isDmarcRecord(readTxtContent(record.content)));
    const isBlocked = (records: CloudflareRecord[], value: string) => records.length === 1 && readTxtContent(records[0]!.content) === value;
    // A record already there keeps its other tags, such as the report addresses.
    const dmarcValue = dmarc.length === 1 ? mergeDmarcPolicy(readTxtContent(dmarc[0]!.content)) : dmarcRecord;
    if (isBlocked(spf, noMailSpfRecord) && isBlocked(dmarc, dmarcValue)) return;
    if (apexRecords.some(isRealMx) || spf.some((record) => readTxtContent(record.content) !== noMailSpfRecord)) {
        logger.info(`${apex} has MX or SPF records for its own mail, so blocking mail sent as @${apex} is not offered.`);
        return;
    }

    const block = await confirm({
        default: false,
        message: `Block mail sent as @${apex}? Publishes "${noMailSpfRecord}" and, at _dmarc.${apex}, "${dmarcValue}", which subdomains without their own DMARC record inherit`,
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
                contents: [dmarcValue],
                name: `_dmarc.${apex}`,
                type: 'TXT',
            },
        ],
    );

    logger.success(`${apex} publishes "${noMailSpfRecord}" and _dmarc.${apex} publishes "${dmarcValue}".`);
}

export function parseTags(record: string) {
    const tags = new Map<string, string>();
    for (const tag of record.split(';')) {
        const equals = tag.indexOf('=');
        if (equals !== -1) tags.set(tag.slice(0, equals).trim(), tag.slice(equals + 1).trim());
    }

    return tags;
}

export async function publishOnCloudflare(zone: CloudflareZone, records: DnsRecord[]) {
    const sets = objectValues(groupBy(records, ([type, name]) => `${type} ${name}`)).map((group): DnsRecordSet => {
        const [
            type,
            name,
            value,
        ] = group[0]!;

        return {
            // Other TXT records on the same name, such as site verifications, are left alone.
            contentPrefix: /^v=[^;\s]+/i.exec(value)?.[0],
            contents: group.map((record) => record[2]),
            name,
            type,
        };
    });

    await replaceCloudflareRecords(zone, sets);
    logger.success(`Published the records on Cloudflare (${zone.name}); run check once they resolve.`);
}
