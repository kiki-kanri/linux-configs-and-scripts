import { Path } from '@kikiutils/shared/classes/path';

export interface OsRelease {
    id: string;
    prettyName: string;
    versionCodename: string;
    versionId: string;
}

export function assertRoot() {
    if (process.getuid?.() !== 0) throw new Error('Root is required; rerun with sudo.');
}

export function getLinuxArch() {
    if (process.platform !== 'linux') throw new Error(`Only Linux is supported, not ${process.platform}.`);
    if (process.arch !== 'arm64' && process.arch !== 'x64') throw new Error(`Unsupported architecture: ${process.arch}.`);
    return process.arch;
}

export async function readOsRelease(): Promise<OsRelease> {
    const fields = new Map<string, string>();
    for (const line of (await new Path('/etc/os-release').readFile('utf8')).split('\n')) {
        const match = /^([A-Z_]+)=(.*)$/.exec(line);
        if (match) fields.set(match[1]!, match[2]!.replace(/^(["'])(.*)\1$/, '$2'));
    }

    return {
        id: fields.get('ID') ?? '',
        prettyName: fields.get('PRETTY_NAME') ?? '',
        versionCodename: fields.get('VERSION_CODENAME') ?? '',
        versionId: fields.get('VERSION_ID') ?? '',
    };
}
