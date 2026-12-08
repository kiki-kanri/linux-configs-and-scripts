import { Path } from '@kikiutils/shared/classes/path';

/** Proxmox VE keeps its cluster file system here. */
export async function isProxmox() {
    return await new Path('/etc/pve').exists();
}
