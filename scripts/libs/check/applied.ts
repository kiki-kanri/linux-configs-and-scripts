import { Buffer } from 'node:buffer';

import { objectKeys } from 'ts-extras';

import * as paths from '../../constants/paths';
import { listBinFiles } from '../bin';
import { listConfFiles } from '../conf';
import { carryOverTunables } from '../nginx/conf';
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

// Compared with the per-host tunables it keeps carried over, as install/nginx.ts writes it.
const nginxMainConf = 'etc/nginx/nginx.conf';

export async function checkAppliedScripts() {
    const results: CheckResult[] = [];
    const applied = await readAppliedScripts();
    const steps = await readBootstrapSteps();
    let current = 0;
    for (const script of [
        ...new Set([
            ...steps.all,
            ...objectKeys(applied),
        ]),
    ].sort()) {
        const entry = applied[script];
        const scriptPath = paths.repo.scriptsDir.join(script);
        if (!entry) {
            results.push(steps.required.has(script)
                ? fail(`${script} has not run on this host; it is a step of bootstrap.ts, so rerun bootstrap.sh or run the script.`)
                : info(`${script} has not run on this host; it is an optional step of bootstrap.ts.`));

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

/** Files from conf/ and bin/ that differ from the repository. A conf/ file missing from the host is skipped, as its script may not have run, which checkAppliedScripts reports; a bin/ file counts as differing once install/bin.ts has run. */
export async function checkInstalledFiles() {
    const changed: string[] = [];
    for (const {
        relative,
        source,
        target,
    } of await listConfFiles()) {
        const installed = await target.readFileIfExists();
        if (!installed) continue;
        const expected = relative === nginxMainConf ? Buffer.from(carryOverTunables(await source.readFile('utf8'), installed.toString())) : await source.readFile();
        if (Buffer.compare(installed, expected) !== 0) changed.push(target.value);
    }

    if ((await readAppliedScripts())['install/bin.ts']) {
        for (const { source, target } of await listBinFiles()) {
            const installed = await target.readFileIfExists();
            if (!installed || Buffer.compare(installed, await source.readFile()) !== 0) changed.push(target.value);
        }
    }

    if (changed.length === 0) return [ok('Installed configuration files match the repository.')];
    return [warn(`These differ from the repository, because the script that installs them has not run since they changed or they were edited on the host: ${changed.join(', ')}.`)];
}

function formatDay(time: string) {
    return time.slice(0, 10);
}

/** The scripts bootstrap.ts runs, and bootstrap.ts itself; only literal runScript('…') calls are found. The indented or conditional ones are those it asks about or goes on without. */
async function readBootstrapSteps() {
    const source = await paths.repo.scriptsDir.join('bootstrap.ts').readFile('utf8');
    const findSteps = (pattern: RegExp) => [
        'bootstrap.ts',
        ...[...source.matchAll(pattern)].map(([, script]) => script!),
    ];

    return {
        all: findSteps(/runScript\('([^']+)'/g),
        required: new Set(findSteps(/^await runScript\('([^']+)'/gm)),
    };
}
