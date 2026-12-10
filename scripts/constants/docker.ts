// Every bridge network takes its subnet from this one pool, so the subnets UFW filters are exactly the container subnets and include no LAN or VPC range. Docker's default pools span 172.17.0.0/16 to 172.31.0.0/16 and 192.168.0.0/16.
export const dockerAddressPool = {
    base: '172.17.0.0/16',
    size: 24,
};

// ufw-docker both trusts these as sources and filters them as destinations, so the list holds container subnets only; its default, the private ranges, would also trust the hosts of a LAN or VPC. fd00::/8 is the upstream IPv6 default.
export const ufwDockerSubnets = [
    dockerAddressPool.base,
    'fd00::/8',
];
