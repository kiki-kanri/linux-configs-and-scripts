import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';

import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

import { replaceFile } from './fs';

export async function isPackageInstalled(name: string) {
    const { stdout } = await execa(
        'dpkg-query',
        [
            '--status',
            name,
        ],
        { reject: false },
    );

    return /^Status: \S+ ok installed$/m.test(stdout);
}

/** Whether an installed package ships `path`, so a package upgrade would restore its mode. */
export async function isPackagePath(path: string) {
    const { exitCode } = await execa(
        'dpkg-query',
        [
            '--search',
            path,
        ],
        { reject: false },
    );

    return exitCode === 0;
}

/** Rewrites `path` with the copy shipped by the installed version of `name`, matching dpkg's conffile checksum. */
export async function restorePackageConffile(name: string, path: string) {
    const dir = new Path(await mkdtemp(new Path(tmpdir(), `${name}-`).value));
    try {
        // Prints "<package>\t<version>".
        const { stdout } = await execa(
            'dpkg-query',
            [
                '--show',
                name,
            ],
        );

        const [, version] = stdout.split('\t');

        const download = await execa(
            'apt-get',
            [
                'download',
                `${name}=${version}`,
            ],
            {
                cwd: dir.value,
                reject: false,
            },
        );

        if (download.failed) {
            throw new Error(
                `Cannot download ${name} ${version}, likely because the mirrors only carry a newer version: ${download.stderr}. Run apt-get update and apt-get install --only-upgrade ${name}, then rerun.`,
            );
        }

        const [archive] = await dir.readdir();
        await execa(
            'dpkg-deb',
            [
                '--extract',
                dir.join(archive!).value,
                dir.value,
            ],
        );

        const target = new Path(path);
        await replaceFile(target, await dir.join(path.slice(1)).readFile(), (await target.stat()).mode & 0o777);
    } finally {
        await dir.rm({
            force: true,
            recursive: true,
        });
    }
}
