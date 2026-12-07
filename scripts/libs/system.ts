import { Path } from '@kikiutils/shared/classes/path';
import { arrayIncludes } from 'ts-extras';

const supportedReleases = [
    'debian:12',
    'debian:13',
    'ubuntu:24.04',
    'ubuntu:26.04',
    'ubuntu:26.10',
] as const;

export function assertRoot() {
    if (process.getuid?.() !== 0) throw new Error('Root is required; rerun with sudo.');
}

/** The architecture as named by Debian and Go: amd64 or arm64. */
export function getDebianArch() {
    return getLinuxArch() === 'x64' ? 'amd64' : 'arm64';
}

export function getLinuxArch() {
    if (process.platform !== 'linux') throw new Error(`Only Linux is supported, not ${process.platform}.`);
    if (process.arch !== 'arm64' && process.arch !== 'x64') throw new Error(`Unsupported architecture: ${process.arch}.`);
    return process.arch;
}

/** Proxmox VE keeps its cluster file system here. */
export async function isProxmox() {
    return await new Path('/etc/pve').exists();
}

export async function readSupportedOsRelease() {
    const fields = new Map<string, string>();
    for (const line of (await new Path('/etc/os-release').readFile('utf8')).split('\n')) {
        const match = /^([A-Z_]+)=(.*)$/.exec(line);
        if (match) fields.set(match[1]!, match[2]!.replace(/^(["'])(.*)\1$/, '$2'));
    }

    const id = fields.get('ID') ?? '';
    const release = `${id}:${fields.get('VERSION_ID') ?? ''}`;
    if (!arrayIncludes(supportedReleases, release)) throw new Error(`Unsupported operating system release: ${fields.get('PRETTY_NAME') ?? release}.`);
    return {
        id,
        release,
        versionCodename: fields.get('VERSION_CODENAME') ?? '',
    };
}
