import { Path } from '@kikiutils/shared/classes/path';

import * as paths from '../constants/paths';

/**
 * conf/ mirrors the root file system: conf/<path> is installed as /<path>. The mode is passed in because modify-files-permissions.sh resets repository files to 0600. An identical file is left untouched, so its mtime still tells when the content last changed.
 */
export async function installConf(path: string, mode: number) {
    const target = new Path('/', path);
    const data = await paths.repo.conf.join(path).readFile();
    const stat = await target.lstat({ throwIfNoEntry: false });
    if (stat?.isFile() && stat.uid === 0 && stat.gid === 0 && (stat.mode & 0o7777) === mode && (await target.readFile()).equals(data)) return target;

    await target.parent.makeDirectory(0o755);
    await target.replaceFile(data, mode);
    return target;
}
