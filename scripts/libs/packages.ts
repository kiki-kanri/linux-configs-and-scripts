import { execaParsed } from '@kikiutils/scripts-kit/exec';
import { logger } from '@kikiutils/scripts-kit/logger';

/** The installed ones of `names` that apt can purge without taking another package along. A metapackage depending on one would go with it: ubuntu-minimal, which do-release-upgrade requires, or one that brings in what a release adds to its set. */
export async function selectPurgeable(names: readonly string[], installed: ReadonlySet<string>) {
    const purgeable: string[] = [];
    for (const name of names.filter((name) => installed.has(name))) {
        const { stdout } = await execaParsed`apt-get -s purge ${name}`;
        const dependents = [...stdout.matchAll(/^Purg (\S+)/gm)].map((match) => match[1]!).filter((purged) => !names.includes(purged));
        if (dependents.length === 0) purgeable.push(name);
        else logger.warn(`${name} is kept: removing it would also remove ${dependents.join(', ')}.`);
    }

    return purgeable;
}
