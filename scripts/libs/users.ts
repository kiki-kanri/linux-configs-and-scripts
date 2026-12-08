import { execaParsed } from '@kikiutils/scripts-kit/exec';
import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

/** Debian's adduser gives regular accounts UIDs 1000 to 59999. */
export function isRegularUid(uid: number) {
    return uid >= 1000 && uid < 60000;
}

export async function listLoginUsers() {
    const users: Array<{ home: Path; name: string }> = [];
    const { stdout } = await execaParsed`getent passwd`;
    for (const line of stdout.split('\n')) {
        const [
            name, , uid, , , home,
            shell,
        ] = line.split(':');

        if (uid !== '0' && !isRegularUid(Number(uid))) continue;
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

/**
 * As the user: a new file gets its ownership, and nothing in its home directory can redirect a write made as root. New files and directories are private to the user; `mode` also applies to an existing file, which keeps its own otherwise. cat reads standard input directly: execa connects it through a socket, which /dev/stdin cannot reopen.
 */
export async function writeFileAsUser(name: string, path: Path, data: string | Uint8Array, mode?: string) {
    await execa({
        input: data,
        stdio: [
            'pipe',
            'inherit',
            'inherit',
        ],
    })`runuser -u ${name} -- sh -c ${`umask 077 && mkdir -p -- "$(dirname -- "$1")" && cat >"$1"${mode ? ` && chmod ${mode} -- "$1"` : ''}`} sh ${path.value}`;
}
