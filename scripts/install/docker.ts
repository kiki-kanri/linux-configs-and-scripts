// Usage: sudo scripts/kit/run.sh scripts/install/docker.ts [--reinstall]
// Installs Docker Engine and the Compose and Buildx plugins from Docker's apt repository; an installed Docker is kept
// unless --reinstall. Ports published without a host address bind to 127.0.0.1; publish on 0.0.0.0 explicitly.

import { parseArgs } from 'node:util';

import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';
import type { UnknownRecord } from 'type-fest';

import { configureAptRepository } from '../libs/apt';
import { replaceFile } from '../libs/fs';
import {
    assertRoot,
    getLinuxArch,
    readOsRelease,
} from '../libs/system';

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
const daemonConfigPath = new Path('/etc/docker/daemon.json');
const daemonConfig = await daemonConfigPath.exists() ? JSON.parse(await daemonConfigPath.readFile('utf8')) as UnknownRecord : {};
const daemonConfigChanged = daemonConfig.ip !== '127.0.0.1';
if (daemonConfigChanged) {
    logger.info(`Binding published ports to 127.0.0.1 by default in ${daemonConfigPath.value}...`);
    daemonConfig.ip = '127.0.0.1';
    await daemonConfigPath.parent.mkdir({ recursive: true });
    await replaceFile(daemonConfigPath, `${JSON.stringify(daemonConfig, undefined, 4)}\n`, 0o644);
}

logger.info('Enabling and starting the Docker service...');
const systemctl = execa({ stdio: 'inherit' });
await systemctl(
    'systemctl',
    [
        'enable',
        '--now',
        'docker',
    ],
);

// Existing containers keep their bindings until they are recreated.
if (daemonConfigChanged) {
    await systemctl(
        'systemctl',
        [
            'restart',
            'docker',
        ],
    );
}

const { stdout: dockerVersion } = await execa('docker', ['--version']);
const { stdout: composeVersion } = await execa(
    'docker',
    [
        'compose',
        'version',
    ],
);

logger.success(`Docker setup complete: ${dockerVersion}; ${composeVersion}`);
