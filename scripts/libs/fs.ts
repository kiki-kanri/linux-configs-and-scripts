import type { Path } from '@kikiutils/shared/classes/path';

// A sibling temporary path keeps the rename on one filesystem, so readers never see a partial file.
function getTemporaryPath(path: Path) {
    return path.withName(`${path.basename()}.tmp-${process.pid}`);
}

/**
 * Creates `path` and its missing parents with `mode`. A root umask such as 077 would otherwise leave them unreadable to
 * the services that drop privileges after start.
 */
export async function makeDirectory(path: Path, mode: number) {
    const first = await path.mkdir({ recursive: true });
    if (first === undefined) return;
    // mkdir returns the first directory it created, an ancestor of or equal to `path`.
    for (let dir = path; dir.value.startsWith(first); dir = dir.parent) await dir.chmod(mode);
}

/** Without `mode`, the existing file's mode is kept. */
export async function replaceFile(path: Path, data: string | Uint8Array, mode?: number) {
    mode ??= (await path.stat()).mode & 0o7777;
    const temporaryPath = getTemporaryPath(path);
    try {
        await temporaryPath.writeFile(data, { mode });
        // writeFile's mode is masked by umask.
        await temporaryPath.chmod(mode);
        await temporaryPath.rename(path);
    } finally {
        await temporaryPath.rm({ force: true });
    }
}

export async function replaceSymlink(path: Path, target: Path) {
    const temporaryPath = getTemporaryPath(path);
    try {
        await temporaryPath.symlinkTo(target);
        await temporaryPath.rename(path);
    } finally {
        await temporaryPath.rm({ force: true });
    }
}
