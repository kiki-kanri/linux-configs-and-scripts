import type { Path } from '@kikiutils/shared/classes/path';

// A sibling temporary path keeps the rename on one filesystem, so readers never see a partial file.
function getTemporaryPath(path: Path) {
    return path.withName(`${path.basename()}.tmp-${process.pid}`);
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
