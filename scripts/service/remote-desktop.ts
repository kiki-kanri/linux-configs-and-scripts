// Usage: sudo scripts/kit/run.sh scripts/service/remote-desktop.ts [--username <name>]

import { Command } from '@commander-js/extra-typings';
import {
    run,
    runParsed,
} from '@kikiutils/scripts-kit/exec';
import { installMissingPackages } from '@kikiutils/scripts-kit/linux/apt';
import { logger } from '@kikiutils/scripts-kit/logger';
import { resolveValue } from '@kikiutils/scripts-kit/prompt';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';

import { installConf } from '../libs/conf';
import { markApplied } from '../libs/state';

// Where GNOME's Settings puts the certificate it generates.
const certificateDir = new Path('/var/lib/gnome-remote-desktop/.local/share/gnome-remote-desktop/certificates');
const serviceUser = 'gnome-remote-desktop';
const unit = 'gnome-remote-desktop.service';
// What grdctl prints for a setting without a value.
const unset = '(null)';

const options = new Command()
    .description('Turns on the Remote Login of GNOME 47 or later, which shows the login screen over RDP from boot on without anyone logged in at the host. The firewall is left alone: allow the port, 3389/tcp by default, in it yourself. A connection first takes a user name and password of its own, read from RDP_PASSWORD or asked for, then those of an account on the host. Also keeps the host from sleeping.')
    .option('--username <name>', 'user name for connecting, set together with its password; without it, asked when run from a terminal, and the current one, or "rdp", otherwise')
    .parse()
    .opts();

async function readStatus() {
    const { stdout } = await runParsed`grdctl --system status --show-credentials`;
    const status = new Map<string, string>();
    for (const match of stdout.matchAll(/^\t(.+?): (.*)$/gm)) status.set(match[1]!, match[2]!);
    return status;
}

assertRoot();
// grdctl takes the password from standard input since 47.
const gnomeVersion = /^GNOME Shell (\d+)/.exec((await runParsed({ reject: false })`gnome-shell --version`).stdout ?? '')?.[1];
if (!gnomeVersion || Number(gnomeVersion) < 47) throw new Error('This needs GNOME 47 or later, which Debian has from 13 and Ubuntu from 26.04 on.');
await installMissingPackages([
    'gnome-remote-desktop',
    'openssl',
    // Without it grdctl changes nothing.
    'pkexec',
]);

const status = await readStatus();
const currentUsername = status.get('Username') === unset ? undefined : status.get('Username');
const password = await resolveValue({
    env: 'RDP_PASSWORD',
    message: currentUsername ? 'New RDP password, or empty to keep the current user name and password' : 'RDP password, not that of an account on the host',
    required: !currentUsername || options.username !== undefined,
    secret: true,
});

const username = password && await resolveValue({
    default: currentUsername ?? 'rdp',
    message: 'RDP user name',
    value: options.username,
});

await installConf('etc/systemd/sleep.conf.d/zz-linux-configs-remote-desktop.conf', 0o644);

// grdctl exits with 0 even when it fails, so its status is checked at the end.
const hasCertificate = status.get('TLS fingerprint') !== unset;
if (!hasCertificate) {
    const certificate = certificateDir.join('rdp-tls.crt').value;
    const key = certificateDir.join('rdp-tls.key').value;
    await run`runuser -u ${serviceUser} -- mkdir -p ${certificateDir.value}`;
    await runParsed`runuser -u ${serviceUser} -- openssl req -x509 -newkey rsa:4096 -noenc -days 3650 -subj /CN=gnome-remote-desktop -out ${certificate} -keyout ${key}`;
    await runParsed`grdctl --system rdp set-tls-cert ${certificate}`;
    await runParsed`grdctl --system rdp set-tls-key ${key}`;
}

// The password through standard input, out of the process list. The user name cannot come that way too: grdctl's first read takes everything that is there.
if (username) await runParsed({ input: `${password}\n` })`grdctl --system rdp set-credentials ${username}`;
await runParsed`grdctl --system rdp enable`;
await run`systemctl --quiet enable --now ${unit}`;
// It reads them only when it starts. Not otherwise, as this may be running in a remote session.
if (username || !hasCertificate) await run`systemctl restart ${unit}`;

const applied = await readStatus();
const credentialsApplied = username ? applied.get('Username') === username && applied.get('Password') === password : applied.get('Username') === currentUsername;
if (applied.get('Status') !== 'enabled' || applied.get('TLS fingerprint') === unset || !credentialsApplied) {
    throw new Error('Remote Login did not take the settings; see grdctl --system status and journalctl -u gnome-remote-desktop.service.');
}

await markApplied();
logger.success(`Remote Login is on, on port ${applied.get('Port')}/tcp, with the TLS fingerprint ${applied.get('TLS fingerprint')}.`);
logger.info('Allow the port in the firewall for the addresses you connect from.');
logger.info('Log out at the host\'s own screen before connecting with the same account.');
logger.info('Windows needs "use redirection server name:i:1" in its .rdp file.');
