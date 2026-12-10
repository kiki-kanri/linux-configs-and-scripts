import { runParsed } from '@kikiutils/scripts-kit/exec';
import { isProxmoxFirewallEnabled } from '@kikiutils/scripts-kit/linux/os';
import { isUnitActive } from '@kikiutils/scripts-kit/linux/systemd';
import ipaddr from 'ipaddr.js';

import { ufwDockerSubnets } from '../../constants/docker';
import { nginxWebPorts } from '../../constants/nginx';
import * as paths from '../../constants/paths';
import { listUnfilteredBridgeNetworks } from '../docker';
import { readSshdPorts } from '../sshd';
import type { UfwRule } from '../ufw';
import {
    isPortAllowed,
    isUfwActive,
    readUfwRules,
} from '../ufw';

import type { CheckResult } from './result';
import {
    fail,
    info,
    ok,
    warn,
} from './result';

interface Listener {
    address: string;
    port: number;
    process: string;
    protocol: string;
}

// DHCP clients bind these to receive offers, which UFW's before.rules let in.
const dhcpClientPorts = new Set([
    546,
    68,
]);

async function checkDocker(rules: UfwRule[]) {
    const results: CheckResult[] = [];
    const { stdout: containers } = await runParsed`docker ps --format ${'{{.Names}}\t{{.Ports}}'}`;
    const published: string[] = [];
    for (const line of containers.split('\n').filter(Boolean)) {
        const [name, ports = ''] = line.split('\t');
        for (const [mapping, address] of ports.matchAll(/\[?([\d.:a-f]+?)\]?:\d+(?:-\d+)?->\d+(?:-\d+)?\/\w+/g)) {
            if (!isLoopback(address!)) published.push(`${name} ${mapping}`);
        }
    }

    const ufwDockerInstalled = (await paths.ufw.afterRulesPath.readFileIfExists('utf8'))?.includes('# BEGIN UFW AND DOCKER');
    if (published.length > 0 && !ufwDockerInstalled) {
        results.push(warn(`Docker publishes on non-loopback addresses, which UFW does not filter, so these are open to every source: ${published.join(', ')}. Run scripts/install/ufw-docker.ts, or publish on 127.0.0.1.`));
    } else if (published.length > 0) {
        const routeRules = rules.filter((rule) => rule.route && rule.action === 'allow').map((rule) => rule.text);
        results.push(info(`Docker publishes on non-loopback addresses: ${published.join(', ')}. ufw-docker lets in only the sources ufw route rules allow${routeRules.length > 0 ? `: ${routeRules.join('; ')}` : ', and there are none'}.`));
    } else {
        results.push(ok('Docker publishes no port beyond loopback.'));
    }

    if (!ufwDockerInstalled) return results;
    const unfiltered = await listUnfilteredBridgeNetworks();
    if (unfiltered.length > 0) {
        results.push(warn(`Docker networks outside the subnets ufw-docker filters (${ufwDockerSubnets.join(', ')}), whose published ports bypass UFW: ${unfiltered.join('; ')}. Recreate them without a fixed subnet.`));
    }

    return results;
}

export async function checkFirewall() {
    const results: CheckResult[] = [];
    if (!Bun.which('ufw')) return [warn('UFW is not installed; scripts/install/base-packages.ts installs it.')];
    const active = await isUfwActive();
    if (await isProxmoxFirewallEnabled()) {
        // UFW rules mean nothing to traffic the Proxmox VE firewall filters.
        if (active) return [warn('Both the Proxmox VE firewall and UFW are enabled and filter the same traffic; disable UFW.')];
        return [info('The Proxmox VE firewall is enabled; UFW checks skipped.')];
    }

    const rules = await readUfwRules();
    const listeners = await readListeners();
    const sshMissing = (await readSshdPorts()).filter((port) => !isPortAllowed(rules, port, 'tcp'));
    if (active) {
        if (sshMissing.length > 0) results.push(fail(`UFW is active but does not allow the sshd port ${sshMissing.join(', ')}/tcp, so new SSH connections are refused; run ufw allow <port>/tcp comment ssh.`));
        else results.push(ok('UFW is active and allows the sshd port.'));
    } else {
        results.push(warn(`UFW is not enabled${sshMissing.length > 0 ? `, and enabling it now would refuse SSH on ${sshMissing.join(', ')}/tcp` : '; enable it with ufw enable'}.`));
    }

    if (await isUnitActive('nginx.service')) {
        const missing = nginxWebPorts.filter(({ port, protocol }) => !isPortAllowed(rules, port, protocol));
        if (missing.length > 0) {
            results.push(warn(`nginx runs but UFW does not allow ${missing.map(({ port, protocol }) => formatPort([
                port,
                protocol,
            ])).join(', ')}; if the host serves the web, rerun scripts/install/nginx.ts to add them.`));
        } else {
            results.push(ok('UFW allows the nginx ports.'));
        }
    }

    // Docker's published ports reach containers through forwarding, not the host's input rules; checkDocker covers them.
    const exposed = listeners.filter((listener) => !isLoopback(listener.address) && listener.process !== 'docker-proxy' && !(listener.protocol === 'udp' && dhcpClientPorts.has(listener.port)));
    const unallowed = new Map<string, Set<string>>();
    for (const listener of exposed.filter(({ port, protocol }) => !isPortAllowed(rules, port, protocol))) {
        const key = formatPort([
            listener.port,
            listener.protocol,
        ]);

        unallowed.set(key, (unallowed.get(key) ?? new Set()).add(listener.process));
    }

    if (unallowed.size > 0) {
        const list = [...unallowed].map(([port, processes]) => `${port} (${[...processes].join(', ')})`).join(', ');
        results.push(info(active ? `Listening beyond loopback with no UFW rule allowing it, so blocked unless that is unintended: ${list}.` : `Listening beyond loopback, open while UFW is disabled: ${list}.`));
    }

    const idle = rules.filter((rule) => rule.ports && !rule.route && rule.inbound && rule.action !== 'deny' && rule.action !== 'reject' && !listeners.some((listener) => isPortAllowed([rule], listener.port, listener.protocol)));

    if (idle.length > 0) results.push(info(`UFW rules with nothing listening on their ports: ${idle.map((rule) => rule.text).join('; ')}.`));
    if (Bun.which('docker') && await isUnitActive('docker.service')) results.push(...await checkDocker(rules));
    return results;
}

function formatPort([port, protocol]: [number, string]) {
    return `${port}/${protocol}`;
}

function isLoopback(address: string) {
    return ipaddr.isValid(address) && ipaddr.process(address).range() === 'loopback';
}

async function readListeners() {
    const { stdout } = await runParsed`ss -Htulnp`;
    return stdout.split('\n').filter(Boolean).map((line): Listener => {
        const [
            protocol,,,,
            local,,
            process = '',
        ] = line.split(/\s+/);

        const separator = local!.lastIndexOf(':');
        return {
            address: local!.slice(0, separator).replace(/%.*$/, '').replace(/^\[(.*)\]$/, '$1'),
            port: Number(local!.slice(separator + 1)),
            process: /"([^"]+)"/.exec(process)?.[1] ?? '?',
            protocol: protocol!,
        };
    });
}
