// Usage: sudo scripts/kit/run.sh scripts/system/hostname.ts [hostname]

import { hostname as readHostname } from 'node:os';

import { Command } from '@commander-js/extra-typings';
import { run } from '@kikiutils/scripts-kit/exec';
import { updateTextFile } from '@kikiutils/scripts-kit/files';
import { isProxmox } from '@kikiutils/scripts-kit/linux/os';
import { logger } from '@kikiutils/scripts-kit/logger';
import { resolveValue } from '@kikiutils/scripts-kit/prompt';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';

import { markApplied } from '../libs/state';

const [hostnameArgument] = new Command()
    .description('Sets the hostname, also in /etc/hosts, and keeps cloud-init from putting the instance\'s name back. Refuses to run on Proxmox VE.')
    .argument('[hostname]', 'the new hostname; without it, a terminal asks and any other run keeps the current one')
    .parse()
    .processedArgs;

assertRoot();
if (await isProxmox()) throw new Error('This is a Proxmox VE node, whose configuration is stored under its hostname; follow the Proxmox VE documentation to rename it.');

const currentHostname = readHostname();
const hostname = await resolveValue({
    default: currentHostname,
    message: 'Hostname',
    // Dots too: a host may carry its fully qualified name, and the one it has now is the default.
    validate: (value) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i.test(value) ? undefined : 'Labels of letters, digits and hyphens, at most 63 characters each, separated by dots.',
    value: hostnameArgument,
});

// The current one may be only transient: GCP's images write no /etc/hostname, and with cloud-init off and no polkit to let networkd take the DHCP name, the host boots as localhost.
const staticHostname = (await new Path('/etc/hostname').readFileIfExists('utf8'))?.trim();
if (hostname !== currentHostname || hostname !== staticHostname) {
    await run`hostnamectl set-hostname ${hostname}`;
    // The line Debian and Ubuntu resolve the host's own name with; its other names stay.
    await updateTextFile(new Path('/etc/hosts'), (hosts) => hosts.replace(/^127\.0\.1\.1\s.*$/m, (line) => line.split(/(\s+)/).map((word) => word === currentHostname ? hostname : word).join('')));

    // cloud-init would put the instance's name back at the next boot, in the hostname and in /etc/hosts.
    const cloudConfigDir = new Path('/etc/cloud/cloud.cfg.d');
    if (await cloudConfigDir.exists()) await cloudConfigDir.join('99-linux-configs-hostname.cfg').replaceFile('preserve_hostname: true\nmanage_etc_hosts: false\n', 0o644);
}

await markApplied();
logger.success(`Hostname set to ${hostname}.`);
