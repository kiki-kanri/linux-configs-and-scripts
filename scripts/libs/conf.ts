import { Path } from '@kikiutils/shared/classes/path';

// Not all of the paths, for the reason in state.ts.
import * as paths from '../constants/paths/repo';

/**
 * conf/ mirrors the root file system: conf/<path> is installed as /<path>. The mode is passed in because modify-files-permissions.sh resets repository files to 0600.
 */
export async function installConf(path: string, mode: number) {
    const target = new Path('/', path);
    await installFile(target, await paths.confDir.join(path).readFile(), mode);
    return target;
}

/** Returns whether it changed. */
export async function installFile(target: Path, data: string | Uint8Array, mode: number) {
    await target.parent.makeDirectory(0o755);
    // Owned by root as well: a file left to another user with the same content would otherwise stay theirs to edit.
    return await target.replaceFile(
        data,
        {
            gid: 0,
            mode,
            uid: 0,
        },
    );
}

/** The files under conf/<dir>, or all of conf/, with where each is installed. */
export async function listConfFiles(dir = '') {
    const files: Array<{ source: Path; target: Path }> = [];
    for (const entry of await paths.confDir.join(dir).readdir({
        recursive: true,
        withFileTypes: true,
    })) {
        if (!entry.isFile()) continue;
        const source = new Path(entry.parentPath, entry.name);
        files.push({
            source,
            target: new Path('/', paths.confDir.relative(source).value),
        });
    }

    return files;
}
