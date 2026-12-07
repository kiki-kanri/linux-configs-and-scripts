import type { Path } from '@kikiutils/shared/classes/path';

export interface CleanupTask {
    description: string;
    isPresent: () => Promise<boolean>;
    /** Throws when removal is not yet safe; `force` skips that check. */
    remove: (options: { force: boolean }) => Promise<void>;
}

export async function anyExists(paths: Path[]) {
    for (const path of paths) if (await path.exists()) return true;
    return false;
}
