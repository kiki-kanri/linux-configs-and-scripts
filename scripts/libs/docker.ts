import { execaParsed } from '@kikiutils/scripts-kit/exec';
import ipaddr from 'ipaddr.js';

import { ufwDockerSubnets } from '../constants/docker';

function isFilteredSubnet(subnet: string) {
    const [address, prefix] = ipaddr.parseCIDR(subnet);
    return ufwDockerSubnets.some((filtered) => {
        const [range, rangePrefix] = ipaddr.parseCIDR(filtered);
        return address.kind() === range.kind() && prefix >= rangePrefix && address.match(range, rangePrefix);
    });
}

/** Bridge networks with a subnet outside those ufw-docker filters, each as its name followed by its subnets: ports they publish bypass UFW. */
export async function listUnfilteredBridgeNetworks() {
    const { stdout: networkIds } = await execaParsed`docker network ls --quiet --filter driver=bridge`;
    const { stdout: networks } = await execaParsed`docker network inspect ${networkIds.split('\n')} --format ${'{{.Name}}{{range .IPAM.Config}} {{.Subnet}}{{end}}'}`;
    return networks.split('\n').filter((network) => network.split(' ').slice(1).some((subnet) => !isFilteredSubnet(subnet)));
}
