import { cryptoSha256 } from '@kikiutils/shared/crypto-hash';

/** Downloads `url` and verifies it against a SHA-256 hex digest; `name` labels errors. */
export async function downloadVerified(url: string, checksum: string, name: string) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Failed to download ${name}: HTTP ${response.status}.`);
    const data = new Uint8Array(await response.arrayBuffer());
    const actual = cryptoSha256(data);
    if (actual !== checksum) throw new Error(`SHA-256 mismatch for ${name}: expected ${checksum}, got ${actual}.`);
    return data;
}
