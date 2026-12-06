// Every bridge network takes its subnet from this one pool, so the subnets UFW filters are exactly the container subnets
// and include no LAN or VPC range. Docker's default pools span 172.17.0.0/16 to 172.31.0.0/16 and 192.168.0.0/16.
export const dockerAddressPool = {
    base: '172.17.0.0/16',
    size: 24,
};
