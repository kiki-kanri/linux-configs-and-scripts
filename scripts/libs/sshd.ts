import { execaParsed } from '@kikiutils/scripts-kit/exec';
import { Path } from '@kikiutils/shared/classes/path';

/** The effective configuration as `sshd -T` prints it, with lower-case keys and every occurrence of a key in order. */
export async function readSshdConfig() {
    // sshd refuses even to print or check its configuration without this directory. On Ubuntu, where a socket starts sshd, it only appears with the first connection, which a host set up from its console has not had.
    await new Path('/run/sshd').makeDirectory(0o755);
    const settings = new Map<string, string[]>();
    const { stdout } = await execaParsed`/usr/sbin/sshd -T`;
    for (const line of stdout.split('\n')) {
        const [name, ...values] = line.split(' ');
        // OpenSSH on Ubuntu 26.10 prints ListenAddress where earlier versions print listenaddress.
        const key = name!.toLowerCase();
        settings.set(
            key,
            [
                ...settings.get(key) ?? [],
                values.join(' '),
            ],
        );
    }

    return settings;
}

/** Every port sshd listens on: ListenAddress lines carry them all, including ports set there instead of with Port. */
export async function readSshdPorts() {
    const addresses = (await readSshdConfig()).get('listenaddress') ?? [];
    return [...new Set(addresses.flatMap((address) => /:(\d+)$/.exec(address)?.[1] ?? []).map(Number))];
}
