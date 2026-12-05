import { execa } from 'execa';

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
