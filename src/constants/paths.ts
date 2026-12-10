import { Path } from '@kikiutils/shared/classes/path';

// Downstream, kit sits at scripts/kit.
export const scriptsDir = new Path(import.meta.dir, '..', '..', '..');

/** The repository root, which holds scripts/. */
export const projectDir = scriptsDir.parent;
