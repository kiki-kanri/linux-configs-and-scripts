import { Path } from '@kikiutils/shared/classes/path';

import * as paths from '../constants/paths';

export async function listBinFiles() {
    return (await paths.repo.binDir.readdir()).filter((file) => file.endsWith('.sh')).map((file) => ({
        source: paths.repo.binDir.join(file),
        target: paths.system.localBinDir.join(new Path(file).stem),
    }));
}
