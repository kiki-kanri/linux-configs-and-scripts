import { Path } from '@kikiutils/shared/classes/path';
import { cryptoSha256 } from '@kikiutils/shared/crypto-hash';

import { replaceFile } from './fs';

export interface AptRepository {
    architecture: string;
    components: string;

    keyChecksum: string;
    keyUrl: string;
    /** File name under /etc/apt/keyrings and /etc/apt/sources.list.d, without extension. */
    name: string;
    suite: string;
    uri: string;
}

/**
 * Writes the signing key, verified against a pinned SHA-256, and a deb822 source. Removes the one-line `<name>.list`
 * left by vendor setup scripts, which would duplicate the source.
 */
export async function configureAptRepository(repository: AptRepository) {
    const response = await fetch(repository.keyUrl);
    if (!response.ok) throw new Error(`Failed to download the ${repository.name} key: HTTP ${response.status}.`);
    const key = new Uint8Array(await response.arrayBuffer());
    if (cryptoSha256(key) !== repository.keyChecksum) {
        throw new Error(`${repository.name} key SHA-256 mismatch; verify the new key with the vendor and update keyChecksum.`);
    }

    const keyPath = new Path('/etc/apt/keyrings', `${repository.name}.asc`);
    await keyPath.parent.mkdir({ recursive: true });
    await replaceFile(keyPath, key, 0o644);
    await new Path('/etc/apt/sources.list.d', `${repository.name}.list`).rm({ force: true });
    await replaceFile(
        new Path('/etc/apt/sources.list.d', `${repository.name}.sources`),
        [
            'Types: deb',
            `URIs: ${repository.uri}`,
            `Suites: ${repository.suite}`,
            `Components: ${repository.components}`,
            `Architectures: ${repository.architecture}`,
            `Signed-By: ${keyPath.value}`,
            '',
        ].join('\n'),
        0o644,
    );
}
