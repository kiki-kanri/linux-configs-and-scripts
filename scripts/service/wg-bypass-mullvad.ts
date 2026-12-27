// Usage: sudo scripts/kit/run.sh scripts/service/wg-bypass-mullvad.ts

import { Command } from '@commander-js/extra-typings';
import {
    run,
    runParsed,
} from '@kikiutils/scripts-kit/exec';
import { updateTextFile } from '@kikiutils/scripts-kit/files';
import { installMissingPackages } from '@kikiutils/scripts-kit/linux/apt';
import { isUnitActive } from '@kikiutils/scripts-kit/linux/systemd';
import { logger } from '@kikiutils/scripts-kit/logger';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';

import {
    installConf,
    installFile,
} from '../libs/conf';
import { markApplied } from '../libs/state';

// Mullvad's own marks for traffic excluded from its tunnel, see https://mullvad.net/en/help/split-tunneling-with-linux-advanced: its routing goes by the first, its firewall by the second.
const routingMark = '0x6d6f6c65';
const connectionMark = '0x00000f41';

new Command().description('Keeps the WireGuard interfaces that are up, other than Mullvad\'s own, outside the tunnel of the Mullvad VPN app: their encrypted packets take the normal route, and its firewall lets those and the host\'s own traffic inside the interfaces through, also while it blocks everything else. Works for interfaces of wg-quick@.service and NetworkManager, whose listening port it makes permanent. Rerun after adding an interface.').parse();

async function getPersist(name: string) {
    if (await isUnitActive(`wg-quick@${name}.service`)) {
        return async (port: string) => {
            await updateTextFile(new Path('/etc/wireguard', `${name}.conf`), (config) => setInterfaceKey(setInterfaceKey(config, 'FwMark', routingMark), 'ListenPort', port));
        };
    }

    // NetworkManager also shows the interfaces others started, as connected (externally), but does not keep what is set on those.
    const [connection, state] = (await runParsed({ reject: false })`nmcli -g GENERAL.CON-UUID,GENERAL.STATE device show ${name}`).stdout?.split('\n') ?? [];
    // nmcli reads the mark as hexadecimal, with or without the prefix.
    if (connection && !state?.includes('externally')) return async (port: string) => void await run`nmcli connection modify uuid ${connection} wireguard.fwmark ${routingMark} wireguard.listen-port ${port}`;
    throw new Error(`${name} belongs to neither wg-quick@${name}.service nor NetworkManager; start it through one of them, then rerun.`);
}

function setInterfaceKey(config: string, key: string, value: string) {
    const line = `${key} = ${value}`;
    const existing = new RegExp(`^[ \\t]*${key}[ \\t]*=.*$`, 'im');
    return existing.test(config) ? config.replace(existing, line) : config.replace(/^[ \t]*\[Interface\].*$/im, (header) => `${header}\n${line}`);
}

assertRoot();
await installMissingPackages([
    'nftables',
    'wireguard-tools',
]);

const names = (await runParsed`wg show interfaces`).stdout.split(/\s+/).filter((name) => name && !name.endsWith('-mullvad'));
if (names.length === 0) throw new Error('No WireGuard interface is up; bring it up, then rerun.');
const interfaces = await Promise.all(names.map(async (name) => {
    // wg-quick would put its default route into the table named after the mark, which is Mullvad's.
    if (/\/0\b/.test((await runParsed`wg show ${name} allowed-ips`).stdout)) throw new Error(`${name} takes all traffic (AllowedIPs with /0), which cannot work next to Mullvad; narrow its AllowedIPs, then rerun.`);
    return {
        name,
        persist: await getPersist(name),
        // WireGuard sends and receives everything on this one port, so the rules hold whatever the peers' addresses are.
        port: (await runParsed`wg show ${name} listen-port`).stdout,
    };
}));

// A file for each, so that a rerun keeps the rules of an interface that is down.
for (const { name, port } of interfaces) {
    await installFile(
        new Path('/etc/wg-bypass-mullvad.d', `${name}.nft`),
        `table inet wg_bypass_mullvad {
    chain input {
        type filter hook input priority -100; policy accept;
        iifname "${name}" ct mark set ${connectionMark}
        udp dport ${port} ct mark set ${connectionMark}
    }

    chain output {
        type filter hook output priority -100; policy accept;
        oifname "${name}" ct mark set ${connectionMark}
        meta mark ${routingMark} udp sport ${port} ct mark set ${connectionMark}
    }
}
`,
        0o644,
    );
}

await installConf('etc/wg-bypass-mullvad.nft', 0o644);
await installConf('etc/systemd/system/nftables.service.d/zz-wg-bypass-mullvad.conf', 0o644);
await installConf('etc/systemd/system/wg-bypass-mullvad.service', 0o644);
await run`systemctl daemon-reload`;
await run`systemctl --quiet enable wg-bypass-mullvad.service`;
await run`systemctl restart wg-bypass-mullvad.service`;
for (const {
    name,
    persist,
    port,
} of interfaces) {
    await persist(port);
    // At once and without a reconnect, which would cut a session running this through the interface.
    await run`wg set ${name} fwmark ${routingMark}`;
    logger.success(`${name} bypasses Mullvad, on port ${port}/udp.`);
}

await markApplied();
