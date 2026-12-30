import { run } from '@kikiutils/scripts-kit/exec';
import { installMissingPackages } from '@kikiutils/scripts-kit/linux/apt';

import { installConf } from './conf';

/** Installs conf/usr/share/glib-2.0/schemas/90_linux-configs-<name>.gschema.override, which changes defaults only: what a user sets wins. Running applications see it after the next login. */
export async function installSettingsDefaults(name: string) {
    // glib-compile-schemas, and gsettings.
    await installMissingPackages(['libglib2.0-bin']);
    const path = await installConf(`usr/share/glib-2.0/schemas/90_linux-configs-${name}.gschema.override`, 0o644);
    await run`glib-compile-schemas ${path.parent.value}`;
}
