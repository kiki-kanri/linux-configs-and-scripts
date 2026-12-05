import { resolveNs } from 'node:dns/promises';

import axios from 'axios';
import type { AxiosRequestConfig } from 'axios';

interface CloudflareRecord {
    content: string;
    id: string;
    proxied?: boolean;
}

export interface CloudflareZone {
    id: string;
    name: string;
    token: string;
}

export interface DnsRecordSet {
    /** Existing records of the same type and name are replaced only when their content starts with this, case-insensitively. */
    contentPrefix?: string;
    contents: string[];
    name: string;
    /** Whether A records go through Cloudflare's proxy; defaults to false. */
    proxied?: boolean;
    type: 'A' | 'TXT';
}

/**
 * The zone holding `name`, looked up by each enclosing name from the longest. Undefined when the token cannot list
 * zones, which needs Zone Read in addition to DNS Edit.
 */
export async function findCloudflareZone(token: string, name: string): Promise<CloudflareZone | undefined> {
    const labels = name.split('.');
    for (let index = 0; index < labels.length - 1; index++) {
        const zoneName = labels.slice(index).join('.');
        const zones = await requestCloudflare<Array<{ id: string }>>(token, 'GET', '/zones', { params: { name: zoneName } }).catch(() => []);
        if (zones[0]) {
            return {
                id: zones[0].id,
                name: zoneName,
                token,
            };
        }
    }
}

/**
 * The closest enclosing name with NS records when Cloudflare serves them. A CNAME, including one from a wildcard, can
 * make a name below the zone apex answer with its target's NS records, so the result only tells whether Cloudflare is
 * involved.
 */
export async function findCloudflareZoneName(name: string) {
    const labels = name.split('.');
    for (let index = 0; index < labels.length - 1; index++) {
        const zone = labels.slice(index).join('.');
        const nameservers = await resolveNs(zone).catch(() => []);
        if (nameservers.length === 0) continue;
        return nameservers.every((nameserver) => nameserver.endsWith('.ns.cloudflare.com')) ? zone : undefined;
    }
}

// The dashboard warns about unquoted TXT content. A DNS string holds at most 255 bytes, so longer values such as DKIM
// keys are split into several quoted strings, which resolvers join back together.
function formatContent(type: DnsRecordSet['type'], value: string) {
    if (type !== 'TXT') return value;
    const escaped = value.replaceAll(/["\\]/g, '\\$&');
    return (escaped.match(/(?:\\.|[^\\]){1,255}/g) ?? ['']).map((chunk) => `"${chunk}"`).join(' ');
}

/** Whether `name` has its own records of any of `types`; a wildcard match does not count. */
export async function hasCloudflareRecords(zone: CloudflareZone, name: string, types: string[]) {
    const params = { 'name.exact': name };
    const records = await requestCloudflare<Array<{ type: string }>>(zone.token, 'GET', `/zones/${zone.id}/dns_records`, { params });
    return records.some((record) => types.includes(record.type));
}

// Records added elsewhere may be unquoted or split differently.
function readTxtContent(content: string) {
    if (!content.startsWith('"')) return content;
    return [...content.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((match) => match[1]!.replaceAll(/\\(.)/g, '$1')).join('');
}

/** Makes the records of each set exactly its contents. Records that already match are left alone. */
export async function replaceCloudflareRecords(zone: CloudflareZone, sets: DnsRecordSet[]) {
    const recordsPath = `/zones/${zone.id}/dns_records`;
    for (const set of sets) {
        const prefix = set.contentPrefix?.toLowerCase();
        const params = {
            'name.exact': set.name,
            'type': set.type,
        };

        const existing = (await requestCloudflare<CloudflareRecord[]>(zone.token, 'GET', recordsPath, { params }))
            .filter((record) => !prefix || readTxtContent(record.content).toLowerCase().startsWith(prefix));

        const write = async (value: string, record?: CloudflareRecord) => {
            const data = {
                content: formatContent(set.type, value),
                name: set.name,
                ...set.type === 'A' ? { proxied: set.proxied ?? false } : {},
                ttl: 1,
                type: set.type,
            };

            if (record) await requestCloudflare(zone.token, 'PATCH', `${recordsPath}/${record.id}`, { data });
            else await requestCloudflare(zone.token, 'POST', recordsPath, { data });
        };

        const spare = [...existing];
        const missing: string[] = [];
        for (const content of set.contents) {
            const index = spare.findIndex((record) => readTxtContent(record.content) === content);
            if (index === -1) {
                missing.push(content);
                continue;
            }

            const [record] = spare.splice(index, 1);
            if ((set.type === 'A' && record!.proxied !== (set.proxied ?? false)) || record!.content !== formatContent(set.type, content)) await write(content, record);
        }

        for (const [index, content] of missing.entries()) await write(content, spare[index]);
        for (const record of spare.slice(missing.length)) await requestCloudflare(zone.token, 'DELETE', `${recordsPath}/${record.id}`);
    }
}

async function requestCloudflare<T = unknown>(
    token: string,
    method: string,
    path: string,
    options: Pick<AxiosRequestConfig, 'data' | 'params'> = {},
) {
    // Failed requests usually carry Cloudflare's error list in the body; a proxy error page does not.
    const { data, status } = await axios.request<string | {
        errors?: Array<{ message: string }>;
        result: T;
        success: boolean;
    }>({
        ...options,
        baseURL: 'https://api.cloudflare.com/client/v4',
        headers: { authorization: `Bearer ${token}` },
        method,
        url: path,
        validateStatus: null,
    });

    if (typeof data === 'object' && data.success) return data.result;
    const errors = typeof data === 'object' ? data.errors?.map((error) => error.message).join('; ') : undefined;
    throw new Error(`Cloudflare API ${method} ${path}: ${errors || `HTTP ${status}`}.`);
}
