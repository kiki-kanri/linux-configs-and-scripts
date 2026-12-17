import { runParsed } from '@kikiutils/scripts-kit/exec';

export interface UfwRule {
    action: string;
    /** Absent for a rule to any address of the host. */
    destination?: string | undefined;
    inbound: boolean;
    interface?: string | undefined;
    /** Absent for a rule on every port. */
    ports?: Array<[number, number]> | undefined;
    protocol?: string | undefined;
    route: boolean;
    /** Absent for a rule open to any source. */
    source?: string | undefined;
    text: string;
}

/** Whether a rule lets new connections in to the port on the host itself; unrestricted also requires it to take them from every source, on every interface and to every address. */
export function isPortAllowed(rules: UfwRule[], port: number, protocol: string, options?: { unrestricted?: boolean }) {
    return rules.some((rule) => {
        if (
            rule.route
            || !rule.inbound
            // A rule for an interface without ports, such as one trusting a bridge, says nothing about a port open to the network.
            || (rule.interface && !rule.ports)
            || (options?.unrestricted && (rule.source || rule.interface || rule.destination))
            || ![
                'allow',
                'limit',
            ].includes(rule.action)
        ) return false;

        if (rule.protocol && rule.protocol !== protocol) return false;
        return !rule.ports || rule.ports.some(([start, end]) => port >= start && port <= end);
    });
}

export async function isUfwActive() {
    return (await runParsed`ufw status`).stdout.startsWith('Status: active');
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

    // ufw prints the parts in this order. An application profile, as in ufw allow log 'Site to Site', has neither from, to nor an interface, and only names its ports through the profile.
    const full = /^(route )?(allow|deny|reject|limit)((?: in on \S+)?(?: out on \S+| out)?(?: log(?:-all)?)?)((?: (?:from|to) .*)?)$/.exec(text.replace(/ comment '.*'$/, ''));
    if (!full || (!full[4] && !/ (?:in|out) on /.test(full[3]!)) || full[4]!.includes(' app ')) return;
    const rest = `${full[3]}${full[4]}`;
    const port = / to \S+ port ([\d,:]+)/.exec(rest)?.[1];
    const source = / from (\S+)/.exec(rest)?.[1];
    const destination = / to (\S+)/.exec(rest)?.[1];
    return {
        action: full[2]!,
        destination: destination === 'any' ? undefined : destination,
        // Only route rules name both directions; any other rule starting with out filters outgoing traffic.
        inbound: !/^ out\b/.test(rest),
        interface: / in on (\S+)/.exec(rest)?.[1],
        ports: port ? parsePorts(port) : undefined,
        protocol: / proto (\w+)/.exec(rest)?.[1],
        route: !!full[1],
        source: source === 'any' ? undefined : source,
        text,
    };
}

/** The rules as added, whether or not UFW is enabled, unlike ufw status. */
export async function readUfwRules() {
    const { stdout } = await runParsed`ufw show added`;
    return stdout.split('\n').filter((line) => line.startsWith('ufw ')).map(parseUfwRule).filter((rule) => rule !== undefined);
}
