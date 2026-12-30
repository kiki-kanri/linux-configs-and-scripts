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

/** The files under conf/<dir>, or all of conf/, with where each is installed; .gitkeep files only hold empty directories in the repository. */
export async function listConfFiles(dir = '') {
    const files: Array<{ relative: string; source: Path; target: Path }> = [];
    for (const entry of await paths.confDir.join(dir).readdir({
        recursive: true,
        withFileTypes: true,
    })) {
        if (!entry.isFile() || entry.name === '.gitkeep') continue;
        const source = new Path(entry.parentPath, entry.name);
        const relative = paths.confDir.relative(source).value;
        files.push({
            relative,
            source,
            target: new Path('/', relative),
        });
    }

    return files;
}
