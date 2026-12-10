import { execaParsed } from '@kikiutils/scripts-kit/exec';
import { isProxmox } from '@kikiutils/scripts-kit/linux/system';
import { Path } from '@kikiutils/shared/classes/path';
import ipaddr from 'ipaddr.js';

import { dockerAddressPool } from '../../constants/docker';
import { readSshdConfig } from '../sshd';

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

interface UfwRule {
    action: string;
    inbound: boolean;
    interface?: string;
    /** Absent for a rule on every port. */
    ports?: Array<[number, number]>;
    protocol?: string;
    route: boolean;
    text: string;
}

// The subnets scripts/install/ufw-docker.ts passes to ufw-docker.
const dockerSubnets = [
    dockerAddressPool.base,
    'fd00::/8',
];

// DHCP clients bind these to receive offers, which UFW's before.rules let in.
const dhcpClientPorts = new Set([
    546,
    68,
]);

const webPorts: Array<[number, string]> = [
    [
        80,
        'tcp',
    ],
    [
        443,
        'tcp',
    ],
    [
        443,
        'udp',
    ],
];

async function checkDocker(rules: UfwRule[]) {
    const results: CheckResult[] = [];
    const { stdout: containers } = await execaParsed`docker ps --format ${'{{.Names}}\t{{.Ports}}'}`;
    const published: string[] = [];
    for (const line of containers.split('\n').filter(Boolean)) {
        const [name, ports = ''] = line.split('\t');
        for (const [mapping, address] of ports.matchAll(/\[?([\d.:a-f]+?)\]?:\d+(?:-\d+)?->\d+(?:-\d+)?\/\w+/g)) {
            if (!isLoopback(address!)) published.push(`${name} ${mapping}`);
        }
    }

    const ufwDockerInstalled = (await new Path('/etc/ufw/after.rules').readFileIfExists('utf8'))?.includes('# BEGIN UFW AND DOCKER');
    if (published.length > 0 && !ufwDockerInstalled) {
        results.push(warn(`Docker publishes on non-loopback addresses, which UFW does not filter, so these are open to every source: ${published.join(', ')}. Run scripts/install/ufw-docker.ts, or publish on 127.0.0.1.`));
    } else if (published.length > 0) {
        const routeRules = rules.filter((rule) => rule.route && rule.action === 'allow').map((rule) => rule.text);
        results.push(info(`Docker publishes on non-loopback addresses: ${published.join(', ')}. ufw-docker lets in only the sources ufw route rules allow${routeRules.length > 0 ? `: ${routeRules.join('; ')}` : ', and there are none'}.`));
    } else {
        results.push(ok('Docker publishes no port beyond loopback.'));
    }

    if (!ufwDockerInstalled) return results;
    const { stdout: networkIds } = await execaParsed`docker network ls --quiet --filter driver=bridge`;
    const { stdout: networks } = await execaParsed`docker network inspect ${networkIds.split('\n')} --format ${'{{.Name}}{{range .IPAM.Config}} {{.Subnet}}{{end}}'}`;
    const unfiltered = networks.split('\n').filter((network) => network.split(' ').slice(1).some((subnet) => !isFilteredDockerSubnet(subnet)));
    if (unfiltered.length > 0) {
        results.push(warn(`Docker networks outside the subnets ufw-docker filters (${dockerSubnets.join(', ')}), whose published ports bypass UFW: ${unfiltered.join('; ')}. Recreate them without a fixed subnet.`));
    }

    return results;
}

export async function checkFirewall() {
    const results: CheckResult[] = [];
    if (!Bun.which('ufw')) return [warn('UFW is not installed; scripts/install/base-packages.ts installs it.')];
    const active = (await execaParsed`ufw status`).stdout.startsWith('Status: active');
    if (await isProxmox() && (await execaParsed({ reject: false })`pve-firewall status`).stdout.startsWith('Status: enabled')) {
        // UFW rules mean nothing to traffic the Proxmox VE firewall filters.
        if (active) return [warn('Both the Proxmox VE firewall and UFW are enabled and filter the same traffic; disable UFW.')];
        return [info('The Proxmox VE firewall is enabled; UFW checks skipped.')];
    }

    const rules = await readUfwRules();
    const listeners = await readListeners();
    // ListenAddress lines carry every listening port, including ports set there instead of with Port.
    const sshPorts = [...new Set(((await readSshdConfig()).get('listenaddress') ?? []).flatMap((address) => /:(\d+)$/.exec(address)?.[1] ?? []).map(Number))];
    const sshMissing = sshPorts.filter((port) => !rules.some((rule) => isAllowedBy(rule, port, 'tcp')));
    if (active) {
        if (sshMissing.length > 0) results.push(fail(`UFW is active but does not allow the sshd port ${sshMissing.join(', ')}/tcp, so new SSH connections are refused; run ufw allow <port>/tcp comment ssh.`));
        else results.push(ok('UFW is active and allows the sshd port.'));
    } else {
        results.push(warn(`UFW is not enabled${sshMissing.length > 0 ? `, and enabling it now would refuse SSH on ${sshMissing.join(', ')}/tcp` : '; enable it with ufw enable'}.`));
    }

    if ((await execaParsed({ reject: false })`systemctl is-active nginx.service`).stdout === 'active') {
        const missing = webPorts.filter(([port, protocol]) => !rules.some((rule) => isAllowedBy(rule, port, protocol)));
        if (missing.length > 0) {
            results.push(warn(`nginx runs but UFW does not allow ${missing.map(formatPort).join(', ')}; if the host serves the web, rerun scripts/install/nginx.ts to add them.`));
        } else {
            results.push(ok('UFW allows the nginx ports.'));
        }
    }

    // Docker's published ports reach containers through forwarding, not the host's input rules; checkDocker covers them.
    const exposed = listeners.filter((listener) => !isLoopback(listener.address) && listener.process !== 'docker-proxy' && !(listener.protocol === 'udp' && dhcpClientPorts.has(listener.port)));
    const unallowed = new Map<string, Set<string>>();
    for (const listener of exposed.filter(({ port, protocol }) => !rules.some((rule) => isAllowedBy(rule, port, protocol)))) {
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

    const idle = rules.filter((rule) => rule.ports && !rule.route && rule.inbound && rule.action !== 'deny' && rule.action !== 'reject' && !listeners.some((listener) => isAllowedBy(rule, listener.port, listener.protocol)));

    if (idle.length > 0) results.push(info(`UFW rules with nothing listening on their ports: ${idle.map((rule) => rule.text).join('; ')}.`));
    if (Bun.which('docker') && (await execaParsed({ reject: false })`systemctl is-active docker.service`).stdout === 'active') results.push(...await checkDocker(rules));
    return results;
}

function formatPort([port, protocol]: [number, string]) {
    return `${port}/${protocol}`;
}

function isAllowedBy(rule: UfwRule, port: number, protocol: string) {
    if (
        rule.route
        || !rule.inbound
        // A rule for an interface without ports, such as one trusting a bridge, says nothing about a port open to the network.
        || (rule.interface && !rule.ports)
        || ![
            'allow',
            'limit',
        ].includes(rule.action)
    ) return false;

    if (rule.protocol && rule.protocol !== protocol) return false;
    return !rule.ports || rule.ports.some(([start, end]) => port >= start && port <= end);
}

function isFilteredDockerSubnet(subnet: string) {
    const [address, prefix] = ipaddr.parseCIDR(subnet);
    return dockerSubnets.some((filtered) => {
        const [range, rangePrefix] = ipaddr.parseCIDR(filtered);
        return address.kind() === range.kind() && prefix >= rangePrefix && address.match(range, rangePrefix);
    });
}

function isLoopback(address: string) {
    return ipaddr.isValid(address) && ipaddr.process(address).range() === 'loopback';
}

function parsePorts(value: string) {
    return value.split(',').map((range) => {
        const [start, end = start] = range.split(':').map(Number);
        return [
            start!,
            end!,
        ] as [number, number];
    });
}

/**
 * Parses a line of ufw show added. Rules open to any source come in the short form, ufw <action> [out] [log] <ports>[/<protocol>]; the rest in the full form with from, to, port, proto and in on. Rules naming an application profile are skipped: their ports are in the profile.
 */
function parseUfwRule(line: string): UfwRule | undefined {
    const text = line.slice('ufw '.length);
    const short = /^(allow|deny|reject|limit)( out)?(?: log(?:-all)?)? ([\d,:]+)(?:\/(\w+))?(?: comment .*)?$/.exec(text);
    if (short) {
        return {
            action: short[1]!,
            inbound: !short[2],
            ports: parsePorts(short[3]!),
            protocol: short[4],
            route: false,
            text,
        };
    }

    const full = /^(route )?(allow|deny|reject|limit)((?: (?:in|out|log|log-all|from|to)\b.*)?)$/.exec(text.replace(/ comment '.*'$/, ''));
    if (!full || full[3]!.includes(' app ')) return;
    const rest = full[3]!;
    const port = / to \S+ port ([\d,:]+)/.exec(rest)?.[1];
    return {
        action: full[2]!,
        // Only route rules name both directions; any other rule starting with out filters outgoing traffic.
        inbound: !/^ out\b/.test(rest),
        interface: / in on (\S+)/.exec(rest)?.[1],
        ports: port ? parsePorts(port) : undefined,
        protocol: / proto (\w+)/.exec(rest)?.[1],
        route: !!full[1],
        text,
    };
}

async function readListeners() {
    const { stdout } = await execaParsed`ss -Htulnp`;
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

async function readUfwRules() {
    const { stdout } = await execaParsed`ufw show added`;
    return stdout.split('\n').filter((line) => line.startsWith('ufw ')).map(parseUfwRule).filter((rule) => rule !== undefined);
}
