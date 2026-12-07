// Usage: sudo scripts/kit/run.sh scripts/install/docker.ts [--reinstall]

import { Command } from '@commander-js/extra-typings';
import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';
import { isEqual } from 'es-toolkit';
import { execa } from 'execa';

import { dockerAddressPool } from '../constants/docker';
import * as paths from '../constants/paths';
import {
    configureAptRepository,
    updateAptIndex,
} from '../libs/apt';
import { installConf } from '../libs/conf';
import { isPackageInstalled } from '../libs/dpkg';
import { run } from '../libs/exec';
import {
    makeDirectory,
    replaceFile,
} from '../libs/fs';
import {
    assertRoot,
    getDebianArch,
    readSupportedOsRelease,
} from '../libs/system';

interface DockerDaemonConfig {
    'default-address-pools'?: Array<typeof dockerAddressPool>;
    'default-network-opts'?: { bridge?: Record<string, string> };
    'ip'?: string;
    'log-driver'?: string;
    'log-opts'?: Record<string, string>;
}

const daemonConfigPath = new Path('/etc/docker/daemon.json');
const loopback = '127.0.0.1';
const bindingOption = 'com.docker.network.bridge.host_binding_ipv4';
const options = new Command()
    .description('Installs Docker Engine. Published ports bind to loopback by default afterwards; publish on 0.0.0.0 explicitly to expose one. Containers created afterwards log with the rotating local driver unless logging is already configured.')
    .option('--reinstall', 'install the latest release over an existing installation')
    .parse()
    .opts();

assertRoot();
const arch = getDebianArch();
const osRelease = await readSupportedOsRelease();
if (await isPackageInstalled('docker-ce') && !options.reinstall) {
    const { stdout } = await execa`docker --version`;
    logger.info(`Docker is already installed: ${stdout}; pass --reinstall to install the latest release.`);
} else {
    // Not get.docker.com: Docker documents it as unsuitable for production.
    logger.info('Configuring the Docker repository...');
    await configureAptRepository({
        architecture: arch,
        components: 'stable',
        keyChecksum: '1500c1f56fa9e26b9b8f42452a553675796ade0807cdce11975eb98170b3a570',
        keyUrl: `https://download.docker.com/linux/${osRelease.id}/gpg`,
        name: 'docker',
        suite: osRelease.versionCodename,
        uri: `https://download.docker.com/linux/${osRelease.id}`,
    });

    logger.info('Installing Docker...');
    await updateAptIndex();
    await run`apt-get install -y ${options.reinstall ? ['--reinstall'] : []}
        containerd.io docker-buildx-plugin docker-ce docker-ce-cli docker-compose-plugin`;
}

logger.info('Keeping IPv4 forwarding enabled for Docker...');
const forwardingConfig = await installConf('etc/sysctl.d/99-zz-docker.conf', 0o644);
await run`${paths.system.systemdSysctl.value} --strict ${forwardingConfig.value}`;

// Published ports bypass UFW, so a port published without a host address must not reach other hosts by accident. Existing containers and networks keep their bindings until they are recreated (`docker compose down` then `up`).
const configStat = await daemonConfigPath.stat({ throwIfNoEntry: false });
const daemonConfig = configStat ? JSON.parse(await daemonConfigPath.readFile('utf8')) as DockerDaemonConfig : {};
// ip covers the built-in bridge. Compose creates its own bridge, which takes its defaults at network creation.
const { stdout: daemonHelp } = await execa`dockerd --help`;
const supportsNetworkDefaults = daemonHelp.includes('--default-network-opt ');
const changeBridgeDefault = supportsNetworkDefaults && daemonConfig['default-network-opts']?.bridge?.[bindingOption] !== loopback;
if (!supportsNetworkDefaults) logger.warn('This Docker Engine only supports setting loopback on the built-in bridge; pass --reinstall to update it.');
// Networks created before the pool was set keep their subnets until they are recreated.
const addressPools = [dockerAddressPool];
// json-file, the default, grows without bound; local rotates and compresses. A driver or options chosen by the administrator stay: options written for json-file can be invalid for local.
const setLogDriver = daemonConfig['log-driver'] === undefined && daemonConfig['log-opts'] === undefined;
const daemonConfigChanged = daemonConfig.ip !== loopback || changeBridgeDefault || setLogDriver || !isEqual(daemonConfig['default-address-pools'], addressPools);
if (daemonConfigChanged) {
    logger.info(`Setting the default port binding (${loopback}), the address pool (${dockerAddressPool.base}) and the log driver in ${daemonConfigPath.value}...`);
    daemonConfig.ip = loopback;
    daemonConfig['default-address-pools'] = addressPools;
    if (setLogDriver) daemonConfig['log-driver'] = 'local';
    if (changeBridgeDefault) {
        const networkDefaults = daemonConfig['default-network-opts'] ??= {};
        const bridgeDefaults = networkDefaults.bridge ??= {};
        bridgeDefaults[bindingOption] = loopback;
    }

    await makeDirectory(daemonConfigPath.parent, 0o755);
    await replaceFile(daemonConfigPath, `${JSON.stringify(daemonConfig, undefined, 4)}\n`, configStat ? undefined : 0o644);
    // Right after the write: a rerun only sees an unchanged file and would leave the daemon on the old settings.
    await run`systemctl restart docker`;
}

logger.info('Enabling and starting the Docker service...');
await run`systemctl enable --now docker`;
const { stdout: dockerVersion } = await execa`docker --version`;
const { stdout: composeVersion } = await execa`docker compose version`;
logger.success(`Docker installed: ${dockerVersion}; ${composeVersion}`);
