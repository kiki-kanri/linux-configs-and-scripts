import { Path } from '@kikiutils/shared/classes/path';

import { replaceFile } from './fs';

// conf/ mirrors the root file system: conf/<path> is installed as /<path>. The mode is passed in because
// modify-files-permissions.sh resets repository files to 0600.
const confDir = new Path(import.meta.dir, '..', '..', 'conf');

/** Installs conf/<path> as /<path>, owned by the current user (root). */
export async function installConf(path: string, mode: number) {
    const target = new Path('/', path);
    await target.parent.mkdir({ recursive: true });
    await replaceFile(target, await confDir.join(path).readFile(), mode);
    return target;
}
