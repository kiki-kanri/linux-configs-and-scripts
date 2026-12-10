// Usage: sudo scripts/kit/run.sh scripts/install/ufw-docker.ts

import { Command } from '@commander-js/extra-typings';
import { downloadVerified } from '@kikiutils/scripts-kit/download';
import { run } from '@kikiutils/scripts-kit/exec';
import { logger } from '@kikiutils/scripts-kit/logger';
import {
    assertRoot,
    requireCommand,
} from '@kikiutils/scripts-kit/system';

import { ufwDockerSubnets } from '../constants/docker';
import * as paths from '../constants/paths';
import { listUnfilteredBridgeNetworks } from '../libs/docker';
import { markApplied } from '../libs/state';
import { isUfwActive } from '../libs/ufw';

// Pinned because upstream has no releases; update both together after reviewing the diff.
const commit = '020a8699f95592561f254d8d4ad1bb40d401dfc7';
const checksum = '643e56b080567c567b4aa28650196849b2a2da5dd0473fd3e5216b0886035ab0';

const binPath = paths.system.localBinDir.join('ufw-docker');
const rulesPaths = [
    paths.ufw.afterRulesPath,
    paths.ufw.after6RulesPath,
];

new Command().description('Installs ufw-docker for Docker\'s iptables backend on a host with active UFW. Use ufw-docker allow to add route exceptions.').parse();

async function readRules() {
    return await Promise.all(rulesPaths.map(async (file) => await file.readFile('utf8')));
}

assertRoot();
requireCommand('docker', 'run scripts/install/docker.ts first');
if (!await isUfwActive()) throw new Error('UFW is not active; allow SSH, run ufw enable, then rerun.');

// Ports published on a bridge network outside the list reach its containers without passing UFW.
const unfiltered = await listUnfilteredBridgeNetworks();
if (unfiltered.length > 0) {
    throw new Error(`Docker networks outside the subnets UFW filters (${ufwDockerSubnets.join(', ')}): ${unfiltered.join('; ')}. Run scripts/install/docker.ts, remove the unused ones (docker network prune), recreate the rest without a fixed subnet (docker compose down, then up), then rerun.`);
}

logger.info(`Downloading ufw-docker ${commit.slice(0, 7)}...`);
const script = await downloadVerified(`https://raw.githubusercontent.com/chaifeng/ufw-docker/${commit}/ufw-docker`, checksum, 'ufw-docker');
await binPath.replaceFile(script, 0o755);

const before = await readRules();
logger.info('Writing the UFW rules for Docker...');
await run`${binPath.value} install --docker-subnets ${ufwDockerSubnets}`;
const after = await readRules();
if (after.some((rules, index) => rules !== before[index])) {
    logger.info('Restarting UFW to load the new rules...');
    await run`systemctl restart ufw`;
} else {
    logger.info('The UFW rules for Docker are up to date.');
}

await markApplied();
logger.success(`ufw-docker installed: ${binPath.value}`);
