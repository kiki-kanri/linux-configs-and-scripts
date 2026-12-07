import { Path } from '@kikiutils/shared/classes/path';

import { execaParsed } from './exec';
import { makeDirectory } from './fs';

/** The effective configuration as `sshd -T` prints it, with lower-case keys and every occurrence of a key in order. */
export async function readSshdConfig() {
    // sshd refuses even to print or check its configuration without this directory. On Ubuntu, where a socket starts
    // sshd, it only appears with the first connection, which a host set up from its console has not had.
    await makeDirectory(new Path('/run/sshd'), 0o755);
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
