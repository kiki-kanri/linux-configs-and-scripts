import { Buffer } from 'node:buffer';

import { Path } from '@kikiutils/shared/classes/path';
import { objectKeys } from 'ts-extras';

import * as paths from '../../constants/paths';
import {
    hashScriptFiles,
    readAppliedScripts,
} from '../state';

import type { CheckResult } from './result';
import {
    fail,
    info,
    ok,
    warn,
} from './result';

// The per-host tunables make the installed nginx.conf differ by design.
const skippedConfFiles = new Set(['etc/nginx/nginx.conf']);

export async function checkAppliedScripts() {
    const results: CheckResult[] = [];
    const applied = await readAppliedScripts();
    const steps = await readBootstrapSteps();
    let current = 0;
    for (const script of [
        ...new Set([
            ...steps,
            ...objectKeys(applied),
        ]),
    ].sort()) {
        const entry = applied[script];
        const scriptPath = paths.repo.scripts.join(script);
        if (!entry) {
            results.push(fail(`${script} has not run on this host; it is a step of bootstrap.ts, so rerun bootstrap.sh or run the script.`));
            continue;
        }

        if (!await scriptPath.exists()) {
            results.push(info(`${script} ran on ${formatDay(entry.time)} but is no longer in the repository.`));
            continue;
        }

        const files = await hashScriptFiles(scriptPath);
        const changed = [
            ...new Set([
                ...objectKeys(entry.files),
                ...objectKeys(files),
            ]),
        ].filter((file) => entry.files[file] !== files[file]).sort();

        if (changed.length > 0) {
            results.push(warn(`${script} has changed since it ran on ${formatDay(entry.time)} (${changed.join(', ')}); rerun it.`));
        } else {
            current++;
        }
    }

    if (current > 0) results.push(ok(`${current} scripts ran at their current version.`));
    return results;
}

/** Files from conf/ and bin/ that are on the host but differ from the repository. Files not on the host belong to scripts that have not run, which checkAppliedScripts reports. */
export async function checkInstalledFiles() {
    const changed: string[] = [];
    for (const entry of await paths.repo.conf.readdir({
        recursive: true,
        withFileTypes: true,
    })) {
        if (!entry.isFile() || entry.name === '.gitkeep') continue;
        const source = new Path(entry.parentPath, entry.name);
        const relativePath = paths.repo.conf.relative(source).value;
        if (skippedConfFiles.has(relativePath)) continue;
        const target = new Path('/', relativePath);
        const installed = await target.readFileIfExists();
        if (installed && Buffer.compare(installed, await source.readFile()) !== 0) changed.push(target.value);
    }

    if ((await readAppliedScripts())['install/bin.ts']) {
        for (const file of (await paths.repo.bin.readdir()).filter((file) => file.endsWith('.sh'))) {
            const target = paths.system.localBin.join(new Path(file).stem);
            const installed = await target.readFileIfExists();
            if (!installed || Buffer.compare(installed, await paths.repo.bin.join(file).readFile()) !== 0) changed.push(target.value);
        }
    }

    if (changed.length === 0) return [ok('Installed configuration files match the repository.')];
    return [warn(`These differ from the repository, because the script that installs them has not run since they changed or they were edited on the host: ${changed.join(', ')}.`)];
}

function formatDay(time: string) {
    return time.slice(0, 10);
}

/** The scripts bootstrap.ts runs, and bootstrap.ts itself. */
async function readBootstrapSteps() {
    const source = await paths.repo.scripts.join('bootstrap.ts').readFile('utf8');
    return [
        'bootstrap.ts',
        ...[...source.matchAll(/runScript\('([^']+)'/g)].map(([, script]) => script!),
    ];
}
