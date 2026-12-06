import { Path } from '@kikiutils/shared/classes/path';

import type { CleanupTask } from '../libs/cleanup';
import { run } from '../libs/exec';

// Earlier versions also set LANGUAGE and LC_ALL system-wide; LC_ALL overrides every other locale setting.
const variables = [
    'LANGUAGE',
    'LC_ALL',
];

// Which one update-locale writes depends on the release, and on newer ones the second is a link to the first; a host
// upgraded across that change can hold both as separate files.
const localePaths = [
    new Path('/etc/locale.conf'),
    new Path('/etc/default/locale'),
];

async function listAffectedFiles() {
    const files = new Set<string>();
    for (const path of localePaths) {
        if (!await path.exists()) continue;
        const file = new Path(await path.realpath());
        const lines = (await file.readFile('utf8')).split('\n');
        if (variables.some((variable) => lines.some((line) => line.startsWith(`${variable}=`)))) files.add(file.value);
    }

    return [...files];
}

export const task: CleanupTask = {
    description: 'the LANGUAGE and LC_ALL system locale variables',
    isPresent: async () => (await listAffectedFiles()).length > 0,
    remove: async () => {
        // A bare name removes the variable.
        for (const file of await listAffectedFiles()) await run`update-locale --locale-file ${file} ${variables}`;
    },
};
