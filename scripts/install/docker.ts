// Usage: sudo scripts/kit/run.sh scripts/install/docker.ts [--reinstall]

import { Command } from '@commander-js/extra-typings';
import { run } from '@kikiutils/scripts-kit/exec';
import {
    configureAptRepository,
    installPackages,
    isPackageInstalled,
    updateAptIndex,
} from '@kikiutils/scripts-kit/linux/apt';
import {
    applySysctl,
    readSupportedOsRelease,
} from '@kikiutils/scripts-kit/linux/os';
import { logger } from '@kikiutils/scripts-kit/logger';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';
import { isEqual } from 'es-toolkit';
import { execa } from 'execa';

import { dockerAddressPool } from '../constants/docker';
import { installConf } from '../libs/conf';
import { markApplied } from '../libs/state';

interface DockerDaemonConfig {
    'bip'?: string;
    'default-address-pools'?: Array<typeof dockerAddressPool>;
    'default-network-opts'?: { bridge?: Record<string, string> };
    'ip'?: string;
    'log-driver'?: string;
    'log-opts'?: Record<string, string>;
}

const daemonConfigPath = new Path('/etc/docker/daemon.json');
// The pool's first /24. Without bip, docker0 keeps the 172.17.0.1/16 from the package's first start, which covers the whole pool, so every new network fails until a reboot.
const bridgeAddress = '172.17.0.1/24';
const loopback = '127.0.0.1';
const bindingOption = 'com.docker.network.bridge.host_binding_ipv4';

const options = new Command()
    .description('Installs Docker Engine. Published ports bind to loopback by default afterwards; publish on 0.0.0.0 explicitly to expose one. Containers created afterwards log with the rotating local driver unless logging is already configured.')
    .option('--reinstall', 'install the latest release over an existing installation')
    .parse()
    .opts();

assertRoot();
const osRelease = await readSupportedOsRelease();
if (await isPackageInstalled('docker-ce') && !options.reinstall) {
    const { stdout } = await execa`docker --version`;
    logger.info(`Docker is already installed: ${stdout}; pass --reinstall to install the latest release.`);
} else {
    // Not get.docker.com: Docker documents it as unsuitable for production.
    logger.info('Configuring the Docker repository...');
    await configureAptRepository({
        components: 'stable',
        keyChecksum: '1500c1f56fa9e26b9b8f42452a553675796ade0807cdce11975eb98170b3a570',
        keyUrl: `https://download.docker.com/linux/${osRelease.id}/gpg`,
        name: 'docker',
        suite: osRelease.versionCodename,
        uri: `https://download.docker.com/linux/${osRelease.id}`,
    });

    logger.info('Installing Docker...');
    await updateAptIndex();
    await installPackages(
        [
            'containerd.io',
            'docker-buildx-plugin',
            'docker-ce',
            'docker-ce-cli',
            'docker-compose-plugin',
        ],
        {
            recommends: true,
            reinstall: options.reinstall,
        },
    );
}

logger.info('Keeping IPv4 forwarding enabled for Docker...');
const forwardingConfigPath = await installConf('etc/sysctl.d/99-zz-docker.conf', 0o644);
await applySysctl(forwardingConfigPath);

// Published ports bypass UFW, so a port published without a host address must not reach other hosts by accident.
const configText = await daemonConfigPath.readFileIfExists('utf8');
const daemonConfig = configText === undefined ? {} : JSON.parse(configText) as DockerDaemonConfig;
// ip covers the built-in bridge. Compose creates its own bridge, which takes its defaults at network creation.
const changeBridgeDefault = daemonConfig['default-network-opts']?.bridge?.[bindingOption] !== loopback;
const addressPools = [dockerAddressPool];
// json-file, the default, grows without bound; local rotates and compresses. A driver or options chosen by the administrator stay: options written for json-file can be invalid for local.
const setLogDriver = daemonConfig['log-driver'] === undefined && daemonConfig['log-opts'] === undefined;
const daemonConfigChanged = daemonConfig.bip !== bridgeAddress || daemonConfig.ip !== loopback || changeBridgeDefault || setLogDriver || !isEqual(daemonConfig['default-address-pools'], addressPools);
if (daemonConfigChanged) {
    logger.info(`Setting the default port binding (${loopback}), the address pool (${dockerAddressPool.base}), the default bridge address (${bridgeAddress}) and the log driver in ${daemonConfigPath.value}...`);
    daemonConfig.bip = bridgeAddress;
    daemonConfig.ip = loopback;
    daemonConfig['default-address-pools'] = addressPools;
    if (setLogDriver) daemonConfig['log-driver'] = 'local';
    if (changeBridgeDefault) {
        const networkDefaults = daemonConfig['default-network-opts'] ??= {};
        const bridgeDefaults = networkDefaults.bridge ??= {};
        bridgeDefaults[bindingOption] = loopback;
    }

    await daemonConfigPath.parent.makeDirectory(0o755);
    await daemonConfigPath.replaceFile(`${JSON.stringify(daemonConfig, undefined, 4)}\n`, configText === undefined ? 0o644 : undefined);
    // Right after the write: a rerun only sees an unchanged file and would leave the daemon on the old settings.
    await run`systemctl restart docker`;
}

logger.info('Enabling and starting the Docker service...');
await run`systemctl --quiet enable --now docker`;
const { stdout: dockerVersion } = await execa`docker --version`;
const { stdout: composeVersion } = await execa`docker compose version`;
await markApplied();
logger.success(`Docker installed: ${dockerVersion}; ${composeVersion}`);
