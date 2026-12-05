import { execa } from 'execa';

export async function isPackageInstalled(name: string) {
    const { stdout } = await execa({ reject: false })`dpkg-query --status ${name}`;
    return /^Status: \S+ ok installed$/m.test(stdout);
}

export async function isPackageOwnedPath(path: string) {
    return (await execa({ reject: false })`dpkg-query --search ${path}`).exitCode === 0;
}
