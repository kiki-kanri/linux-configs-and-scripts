import { cryptoSha256 } from '@kikiutils/shared/crypto-hash';

export async function downloadVerified(url: string, sha256: string, label: string) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Failed to download ${label}: HTTP ${response.status}.`);
    const data = new Uint8Array(await response.arrayBuffer());
    const actual = cryptoSha256(data);
    if (actual !== sha256) throw new Error(`SHA-256 mismatch for ${label}: expected ${sha256}, got ${actual}.`);
    return data;
}
