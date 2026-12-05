import { Path } from '@kikiutils/shared/classes/path';

import { downloadVerified } from './download';
import { run } from './exec';
import {
    makeDirectory,
    replaceFile,
} from './fs';

export interface AptRepository {
    architecture: string;
    components: string;

    keyChecksum: string;
    keyUrl: string;
    name: string;
    suite: string;
    uri: string;
}

export async function configureAptRepository(repository: AptRepository) {
    // A mismatch means the vendor rotated the key; verify the new key with the vendor before updating keyChecksum.
    const key = await downloadVerified(repository.keyUrl, repository.keyChecksum, `the ${repository.name} key`);

    const keyPath = new Path('/etc/apt/keyrings', `${repository.name}.asc`);
    await makeDirectory(keyPath.parent, 0o755);
    await replaceFile(keyPath, key, 0o644);
    // Vendor setup scripts leave a one-line .list, which would duplicate the source.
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

/** A failed source fails here; otherwise the next install would silently use stale or distribution packages. */
export async function updateAptIndex() {
    await run`apt-get update --error-on=any`;
}
