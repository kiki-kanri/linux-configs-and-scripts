import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';

import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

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
    // The distribution's timers run apt too, soon after a first boot among other times, and apt fails on a held lock
    // instead of waiting: apt-daily.service holds the index lock, apt-daily-upgrade.service the dpkg lock the install
    // that follows needs. A oneshot unit is `activating` for as long as it runs.
    while ((await execa({ reject: false })`systemctl is-active apt-daily.service apt-daily-upgrade.service`).stdout.split('\n').includes('activating')) await sleep(2000);
    await run`apt-get update --error-on=any`;
}

/**
 * Downloads the package (`name` or `name=version`), extracts it into a temporary directory and passes the extraction
 * root to `callback`; the directory is always removed.
 */
export async function withPackageFiles<T>(spec: string, callback: (root: Path) => Promise<T>) {
    const dir = new Path(await mkdtemp(new Path(tmpdir(), 'apt-package-').value));
    try {
        // As root: the sandbox user cannot write into the temporary directory.
        const download = await execa({
            cwd: dir.value,
            reject: false,
        })`apt-get download --option APT::Sandbox::User=root ${spec}`;

        if (download.failed) {
            const name = spec.split('=')[0]!;
            throw new Error(`Cannot download ${spec}: ${download.stderr}. If the mirrors only carry a newer version, run apt-get update and apt-get install --only-upgrade ${name}, then rerun.`);
        }

        const [archive] = await dir.readdir();
        await execa`dpkg-deb --extract ${dir.join(archive!).value} ${dir.value}`;
        return await callback(dir);
    } finally {
        await dir.rm({
            force: true,
            recursive: true,
        });
    }
}
