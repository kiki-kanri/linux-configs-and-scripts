import { execa } from 'execa';

import { execaParsed } from './exec';

export async function isPackageInstalled(name: string) {
    const { stdout } = await execa({ reject: false })`dpkg-query --status ${name}`;
    return /^Status: \S+ ok installed$/m.test(stdout);
}

export async function isPackageOwnedPath(path: string) {
    return (await execa({ reject: false })`dpkg-query --search ${path}`).exitCode === 0;
}

export async function listInstalledPackages() {
    // Lines of "<package>\t<state>".
    const { stdout } = await execaParsed`dpkg --get-selections`;
    return new Set(stdout.split('\n').filter((line) => line.endsWith('\tinstall')).map((line) => line.split('\t')[0]!));
}
