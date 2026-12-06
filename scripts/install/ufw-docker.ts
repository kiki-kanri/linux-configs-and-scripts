// Usage: sudo scripts/kit/run.sh scripts/install/ufw-docker.ts
// Installs ufw-docker for Docker's iptables backend on a host with active UFW. Use `ufw-docker allow` to add route
// exceptions.

import {
    BlockList,
    isIPv4,
} from 'node:net';

import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

import { dockerAddressPool } from '../libs/docker';
import { downloadVerified } from '../libs/download';
import {
    execaParsed,
    run,
} from '../libs/exec';
import { replaceFile } from '../libs/fs';
import { assertRoot } from '../libs/system';

// Pinned because upstream has no releases; update both together after reviewing the diff.
const commit = '020a8699f95592561f254d8d4ad1bb40d401dfc7';
const checksum = '643e56b080567c567b4aa28650196849b2a2da5dd0473fd3e5216b0886035ab0';

// ufw-docker both trusts these as sources and filters them as destinations, so the list holds container subnets only;
// its default, the private ranges, would also trust the hosts of a LAN or VPC. fd00::/8 is the upstream IPv6 default.
const dockerSubnets = [
    dockerAddressPool.base,
    'fd00::/8',
];

const binPath = new Path('/usr/local/bin/ufw-docker');
const rulesFiles = [
    new Path('/etc/ufw/after.rules'),
    new Path('/etc/ufw/after6.rules'),
];

function isFiltered(subnet: string) {
    const [address = '', prefix = ''] = subnet.split('/');
    const family = isIPv4(address) ? 'ipv4' : 'ipv6';
    return dockerSubnets.some((trusted) => {
        const [trustedAddress = '', trustedPrefix = ''] = trusted.split('/');
        if (isIPv4(trustedAddress) !== isIPv4(address) || Number(prefix) < Number(trustedPrefix)) return false;
        const block = new BlockList();
        block.addSubnet(trustedAddress, Number(trustedPrefix), family);
        return block.check(address, family);
    });
}

async function readRules() {
    return await Promise.all(rulesFiles.map(async (file) => await file.readFile('utf8')));
}

assertRoot();
if (!Bun.which('docker')) throw new Error('Docker is not installed; run scripts/install/docker.ts first.');
const { stdout: ufwStatus } = await execaParsed`ufw status`;
if (!ufwStatus.startsWith('Status: active')) throw new Error('UFW is not active; allow SSH, run `ufw enable`, then rerun.');

// Ports published on a bridge network outside the list reach its containers without passing UFW.
const { stdout: networkIds } = await execa`docker network ls --quiet --filter driver=bridge`;
const { stdout: networks } = await execa`docker network inspect ${networkIds.split('\n')} --format ${'{{.Name}}{{range .IPAM.Config}} {{.Subnet}}{{end}}'}`;
const unfiltered = networks.split('\n').filter((network) => network.split(' ').slice(1).some((subnet) => !isFiltered(subnet)));
if (unfiltered.length > 0) {
    throw new Error(`Docker networks outside the subnets UFW filters (${dockerSubnets.join(', ')}): ${unfiltered.join('; ')}. Run scripts/install/docker.ts, then remove the unused ones (docker network prune) and recreate the rest without a fixed subnet (docker compose down, then up), then rerun.`);
}

logger.info(`Downloading ufw-docker ${commit.slice(0, 7)}...`);
const script = await downloadVerified(`https://raw.githubusercontent.com/chaifeng/ufw-docker/${commit}/ufw-docker`, checksum, 'ufw-docker');
await replaceFile(binPath, script, 0o755);

const before = await readRules();
logger.info('Writing the UFW rules for Docker...');
await run`${binPath.value} install --docker-subnets ${dockerSubnets}`;
const after = await readRules();
if (after.some((rules, index) => rules !== before[index])) {
    logger.info('Restarting UFW to load the new rules...');
    await run`systemctl restart ufw`;
} else {
    logger.info('The UFW rules for Docker are up to date.');
}

logger.success(`ufw-docker installed: ${binPath.value}`);
