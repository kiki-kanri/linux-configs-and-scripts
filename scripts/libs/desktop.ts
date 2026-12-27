import { Path } from '@kikiutils/shared/classes/path';

/** Every display manager's package links its unit here. The default target does not tell: Ubuntu Server's is graphical.target too. */
export async function isDesktop() {
    return await new Path('/etc/systemd/system/display-manager.service').exists();
}
