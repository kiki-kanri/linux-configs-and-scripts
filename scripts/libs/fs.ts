import type { Path } from '@kikiutils/shared/classes/path';

// A sibling temporary path keeps the rename on one filesystem, so readers never see a partial file.
function getTemporaryPath(path: Path) {
    return path.withName(`${path.basename()}.tmp-${process.pid}`);
}

export async function replaceFile(path: Path, data: string | Uint8Array, mode: number) {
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
