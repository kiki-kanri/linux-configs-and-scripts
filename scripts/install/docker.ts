// Usage: sudo scripts/kit/run.sh scripts/install/docker.ts [--reinstall]
// Installs Docker Engine and the Compose and Buildx plugins from Docker's apt repository; an installed Docker is kept
// unless --reinstall. The default port binding for bridge networks is loopback; publish on 0.0.0.0 explicitly.

import { parseArgs } from 'node:util';

import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

import { configureAptRepository } from '../libs/apt';
import { installConf } from '../libs/conf';
import { replaceFile } from '../libs/fs';
import {
    assertRoot,
    getLinuxArch,
    readOsRelease,
} from '../libs/system';

interface DockerDaemonConfig {
    'default-network-opts'?: { bridge?: Record<string, string> };
    'ip'?: string;
}

const supportedReleases = new Set([
    'debian:12',
    'debian:13',
    'ubuntu:24.04',
    'ubuntu:26.04',
    'ubuntu:26.10',
]);

const { values } = parseArgs({ options: { reinstall: { type: 'boolean' } } });
assertRoot();
const arch = getLinuxArch() === 'x64' ? 'amd64' : 'arm64';
const osRelease = await readOsRelease();
if (!supportedReleases.has(`${osRelease.id}:${osRelease.versionId}`)) {
    throw new Error(`Unsupported operating system release: ${osRelease.prettyName}.`);
}

const installed = Bun.which('docker');
if (installed && !values.reinstall) {
    const { stdout } = await execa('docker', ['--version']);
    logger.info(`Docker is already installed: ${stdout}; use --reinstall to install the latest release.`);
} else {
    // get.docker.com, which hosts set up by the previous script used, is documented as unsuitable for production.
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

    const apt = execa({ stdio: 'inherit' });
    logger.info('Installing Docker...');
    await apt(
        'apt-get',
        [
            'update',
            '--error-on=any',
        ],
    );

    await apt(
        'apt-get',
        [
            'install',
            '-y',
            ...values.reinstall ? ['--reinstall'] : [],
            'containerd.io',
            'docker-buildx-plugin',
            'docker-ce',
            'docker-ce-cli',
            'docker-compose-plugin',
        ],
    );
}

// Published ports bypass UFW, so a port published without a host address must not reach other hosts by accident.
// Existing containers and networks keep their bindings until they are recreated (`docker compose down` then `up`).
const daemonConfigPath = new Path('/etc/docker/daemon.json');
const configStat = await daemonConfigPath.stat({ throwIfNoEntry: false });
const daemonConfig = configStat ? JSON.parse(await daemonConfigPath.readFile('utf8')) as DockerDaemonConfig : {};
const loopback = '127.0.0.1';
const bindingOption = 'com.docker.network.bridge.host_binding_ipv4';
// ip covers the built-in bridge. Compose creates its own bridge, which takes its defaults at network creation.
const { stdout: daemonHelp } = await execa('dockerd', ['--help']);
const supportsNetworkDefaults = daemonHelp.includes('--default-network-opt ');
const changeBridgeDefault = supportsNetworkDefaults && daemonConfig['default-network-opts']?.bridge?.[bindingOption] !== loopback;
if (!supportsNetworkDefaults) logger.warn('This Docker Engine only supports setting loopback on the built-in bridge; use --reinstall to update it.');
const daemonConfigChanged = daemonConfig.ip !== loopback || changeBridgeDefault;
if (daemonConfigChanged) {
    logger.info(`Binding published ports to ${loopback} by default in ${daemonConfigPath.value}...`);
    daemonConfig.ip = loopback;
    if (changeBridgeDefault) {
        const networkDefaults = daemonConfig['default-network-opts'] ??= {};
        const bridgeDefaults = networkDefaults.bridge ??= {};
        bridgeDefaults[bindingOption] = loopback;
    }

    await daemonConfigPath.parent.mkdir({ recursive: true });
    const mode = configStat ? configStat.mode & 0o777 : 0o644;
    await replaceFile(daemonConfigPath, `${JSON.stringify(daemonConfig, undefined, 4)}\n`, mode);
}

logger.info('Keeping IPv4 forwarding enabled for Docker...');
const forwardingConfig = await installConf('etc/sysctl.d/99-zz-docker.conf', 0o644);
await execa(
    '/usr/lib/systemd/systemd-sysctl',
    [
        '--strict',
        forwardingConfig.value,
    ],
    { stdio: 'inherit' },
);

logger.info('Enabling and starting the Docker service...');
const systemctl = execa({ stdio: 'inherit' });
await systemctl(
    'systemctl',
    [
        'enable',
        'docker',
    ],
);

await systemctl(
    'systemctl',
    [
        daemonConfigChanged ? 'restart' : 'start',
        'docker',
    ],
);

const { stdout: dockerVersion } = await execa('docker', ['--version']);
const { stdout: composeVersion } = await execa(
    'docker',
    [
        'compose',
        'version',
    ],
);

logger.success(`Docker setup complete: ${dockerVersion}; ${composeVersion}`);
