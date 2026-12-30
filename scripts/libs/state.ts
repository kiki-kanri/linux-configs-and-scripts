// Not the repository's: every script hashes what this imports, so a changed nginx path would mark all of them as outdated.
import * as kitPaths from '@kikiutils/scripts-kit/constants/paths';
import { EnhancedDate } from '@kikiutils/shared/classes/enhanced-date';
import { Path } from '@kikiutils/shared/classes/path';
import { cryptoSha256 } from '@kikiutils/shared/crypto-hash';
import { isEqual } from 'es-toolkit';

export interface AppliedScript {
    /** SHA-256 of the script and every repository module it imports, keyed by its path in the repository. */
    files: Record<string, string>;
    time: string;
}

const statePath = new Path('/var/lib/linux-configs-and-scripts/applied.json');
const transpiler = new Bun.Transpiler({ loader: 'ts' });

/**
 * Hashes a script and every module it imports from the repository, the kit included. Hashes rather than a commit: a script run from uncommitted changes or from a copy without git history is still compared exactly.
 */
export async function hashScriptFiles(script: Path) {
    const hashes: Record<string, string> = {};
    const pending = [script];
    while (pending.length > 0) {
        const file = pending.pop()!;
        const key = kitPaths.projectDir.relative(file).value;
        if (hashes[key]) continue;
        const source = await file.readFile();
        hashes[key] = cryptoSha256(source);
        for (const { path } of transpiler.scan(source).imports) {
            const resolved = Bun.resolveSync(path, file.parent.value);
            if (resolved.startsWith(`${kitPaths.projectDir.value}/`) && !resolved.includes('/node_modules/')) pending.push(new Path(resolved));
        }
    }

    return hashes;
}

/** Call at the end of an entry script that brings the host to a state, once it has succeeded, so that scripts/check/host.ts can tell whether the host runs the repository's current version of it. */
export async function markApplied() {
    const script = new Path(Bun.main);
    const exists = await statePath.exists();
    const applied = await readAppliedScripts();
    const key = kitPaths.scriptsDir.relative(script).value;
    const files = await hashScriptFiles(script);
    // A rerun of the same version keeps the first time: rerunning a tuning script after the reboot must not mark its settings as pending again.
    applied[key] = {
        files,
        time: isEqual(applied[key]?.files, files) ? applied[key]!.time : new EnhancedDate().toISOString(),
    };

    await statePath.parent.makeDirectory(0o755);
    await statePath.replaceFile(`${JSON.stringify(applied, undefined, 4)}\n`, exists ? undefined : 0o644);
}

/** Keyed by the script's path under scripts/. */
export async function readAppliedScripts() {
    const data = await statePath.readFileIfExists('utf8');
    return (data ? JSON.parse(data) : {}) as Record<string, AppliedScript>;
}
