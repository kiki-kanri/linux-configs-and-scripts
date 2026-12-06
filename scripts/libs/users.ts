import { Path } from '@kikiutils/shared/classes/path';

import { execaParsed } from './exec';

/** root and the regular accounts that can log in and have a home directory. */
export async function listLoginUsers() {
    const users: Array<{ home: Path; name: string }> = [];
    const { stdout } = await execaParsed`getent passwd`;
    for (const line of stdout.split('\n')) {
        const [
            name, , uid, , , home,
            shell,
        ] = line.split(':');

        // Regular accounts start at 1000; 65534 is nobody.
        if (uid !== '0' && (Number(uid) < 1000 || Number(uid) >= 60000)) continue;
        if (shell!.endsWith('/nologin') || shell!.endsWith('/false')) continue;
        const homePath = new Path(home!);
        if (!await homePath.isDirectory()) continue;
        users.push({
            home: homePath,
            name: name!,
        });
    }

    return users;
}
