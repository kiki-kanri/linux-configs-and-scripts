import { cryptoSha256 } from '@kikiutils/shared/crypto-hash';
import axios from 'axios';

export async function downloadVerified(url: string, sha256: string, label: string) {
    const response = await axios.get<ArrayBuffer>(
        url,
        {
            responseType: 'arraybuffer',
            validateStatus: null,
        },
    );

    if (response.status < 200 || response.status >= 300) throw new Error(`Failed to download ${label}: HTTP ${response.status}.`);
    const data = new Uint8Array(response.data);
    const actual = cryptoSha256(data);
    if (actual !== sha256) throw new Error(`SHA-256 mismatch for ${label}: expected ${sha256}, got ${actual}. Rerun; if it persists, verify the file with its publisher before updating the checksum.`);
    return data;
}
