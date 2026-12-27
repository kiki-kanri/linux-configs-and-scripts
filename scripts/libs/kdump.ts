import { run } from '@kikiutils/scripts-kit/exec';
import { Path } from '@kikiutils/shared/classes/path';

/** Call after purging kdump-tools. The package runs update-grub before dpkg deletes its GRUB configuration, so the kernel command line would go on reserving memory for the crash kernel. */
export async function releaseCrashKernelMemory() {
    if (await new Path('/boot/grub/grub.cfg').exists()) await run`update-grub`;
}
