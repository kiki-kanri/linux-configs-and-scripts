import { Buffer } from 'node:buffer';

import { Path } from '@kikiutils/shared/classes/path';

import * as paths from '../constants/paths';

/**
 * conf/ mirrors the root file system: conf/<path> is installed as /<path>. The mode is passed in because modify-files-permissions.sh resets repository files to 0600.
 */
export async function installConf(path: string, mode: number) {
    return await installFile(new Path('/', path), await paths.repo.conf.join(path).readFile(), mode);
}

/** An identical root-owned file with the mode is left untouched, so its mtime still tells when the content last changed. */
export async function installFile(target: Path, data: Uint8Array, mode: number) {
    const stat = await target.lstat({ throwIfNoEntry: false });
    if (stat?.isFile() && stat.uid === 0 && stat.gid === 0 && (stat.mode & 0o7777) === mode && Buffer.compare(await target.readFile(), data) === 0) return target;
    await target.parent.makeDirectory(0o755);
    await target.replaceFile(data, mode);
    return target;
}

/** bin/<name>.sh is installed as /usr/local/bin/<name>. */
export async function listBinFiles() {
    return (await paths.repo.bin.readdir()).filter((file) => file.endsWith('.sh')).map((file) => ({
        source: paths.repo.bin.join(file),
        target: paths.system.localBin.join(new Path(file).stem),
    }));
}

/** The files under conf/<dir>, or all of conf/, with where each is installed; .gitkeep files only hold empty directories in the repository. */
export async function listConfFiles(dir = '') {
    const files: Array<{ relative: string; source: Path; target: Path }> = [];
    for (const entry of await paths.repo.conf.join(dir).readdir({
        recursive: true,
        withFileTypes: true,
    })) {
        if (!entry.isFile() || entry.name === '.gitkeep') continue;
        const source = new Path(entry.parentPath, entry.name);
        const relative = paths.repo.conf.relative(source).value;
        files.push({
            relative,
            source,
            target: new Path('/', relative),
        });
    }

    return files;
}
