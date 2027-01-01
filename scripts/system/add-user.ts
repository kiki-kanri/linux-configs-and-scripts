// Usage: sudo scripts/kit/run.sh scripts/system/add-user.ts [name] [--sudo] [--nopasswd] [--docker] [--ssh-key <key>...] [--data] [--own-nginx-sites] [--yes]

import { Command } from '@commander-js/extra-typings';
import { input } from '@inquirer/prompts';
import { run } from '@kikiutils/scripts-kit/exec';
import {
    getGroupEntry,
    getPasswdEntry,
    writeFileAsUser,
} from '@kikiutils/scripts-kit/linux/users';
import { logger } from '@kikiutils/scripts-kit/logger';
import {
    confirm,
    resolveValue,
} from '@kikiutils/scripts-kit/prompt';
import { assertRoot } from '@kikiutils/scripts-kit/system';
import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

import * as paths from '../constants/paths';

const dataDir = new Path('/data');
const nginxSitesDir = paths.nginx.domainsDir;

const program = new Command()
    .description('Adds a regular user that logs in with SSH keys only: the account has no password. Optionally grants sudo or the docker group, creates /data for it, and gives it the nginx site configurations. A terminal is asked for whatever the options leave open.')
    .argument('[name]', 'the user to add; without it, a terminal asks')
    .option('--sudo', 'add the user to the sudo group')
    .option('--nopasswd', 'let the user run sudo without a password; implies --sudo')
    .option('--docker', 'add the user to the docker group, which is equivalent to root')
    .option(
        '--ssh-key <key>',
        'a public key to put in ~/.ssh/authorized_keys; repeatable',
        (key, keys: string[]) => [
            ...keys,
            key,
        ],
        [],
    )
    .option('--data', `create ${dataDir.value} owned by the user, when it does not exist`)
    .option('--own-nginx-sites', `give the user ${nginxSitesDir.value}`)
    .option('-y, --yes', 'ask nothing; options not given are off')
    .parse();

const [nameArgument] = program.processedArgs;
const options = program.opts();
const interactive = !options.yes && process.stdin.isTTY;

async function ask(value: boolean | undefined, message: string) {
    if (value !== undefined || !interactive) return value ?? false;
    return await confirm({
        default: false,
        message,
    });
}

// One plain public key, as in a .pub file: ssh-keygen also accepts several lines and known_hosts entries, which sshd would not use as keys.
async function validateSshKey(key: string) {
    if (!/^(?:ecdsa-|sk-|ssh-)\S+ \S+(?: [^\n]*)?$/.test(key)) return 'Not a single SSH public key line.';
    const { exitCode } = await execa({
        input: key,
        reject: false,
    })`ssh-keygen -l -f -`;

    return exitCode === 0 ? undefined : 'Not an SSH public key.';
}

if (options.yes && !nameArgument) throw new Error('Pass the name with --yes.');

assertRoot();
const name = await resolveValue({
    message: 'User name',
    // Debian's adduser accepts more, but this keeps names safe in paths, sudoers and other tools.
    validate: (value) => /^[a-z][\d_a-z-]{0,31}$/.test(value) ? undefined : 'Use a lowercase letter, then up to 31 lowercase letters, digits, "_" or "-".',
    value: nameArgument,
});

// adduser also creates a group of the same name.
if (await getPasswdEntry(name)) throw new Error(`${name} is already in passwd; choose another name.`);
if (await getGroupEntry(name)) throw new Error(`${name} is already in group; choose another name.`);

// adduser would reuse a home directory userdel left behind, with its keys.
if (await new Path('/home', name).exists()) throw new Error(`/home/${name} already exists; remove it or choose another name.`);
// sudo would apply rules left from an earlier account of this name, without any option here.
const sudoersPath = paths.system.sudoersDir.join(name);
if (await sudoersPath.exists()) throw new Error(`${sudoersPath.value} already exists; remove it or choose another name.`);

const dockerGroupExists = !!await getGroupEntry('docker');
if (options.docker && !dockerGroupExists) throw new Error('The docker group does not exist; install Docker with scripts/install/docker.ts first, or leave out --docker.');
if (options.ownNginxSites && !await nginxSitesDir.isDirectory()) throw new Error(`${nginxSitesDir.value} does not exist; install nginx with scripts/install/nginx/index.ts first, or leave out --own-nginx-sites.`);
for (const [index, key] of options.sshKey.entries()) {
    const error = await validateSshKey(key);
    // Without the value, which could be a private key pasted by mistake.
    if (error) throw new Error(`--ssh-key number ${index + 1}: ${error}`);
}

const sudo = options.nopasswd || await ask(options.sudo, `Add ${name} to the sudo group?`);
if (sudo && !await paths.system.sudoersDir.isDirectory()) throw new Error(`${paths.system.sudoersDir.value} does not exist; install sudo first, or leave out sudo.`);
const nopasswd = sudo && await ask(options.nopasswd, `Let ${name} run sudo without a password?`);
const docker = dockerGroupExists && await ask(options.docker, `Add ${name} to the docker group? It can then control the host as root.`);
const dataExists = await dataDir.exists();
const data = !dataExists && await ask(options.data, `Create ${dataDir.value} owned by ${name}?`);
const ownNginxSites = await nginxSitesDir.isDirectory() && await ask(options.ownNginxSites, `Give ${name} ${nginxSitesDir.value}?`);
const sshKeys = [...options.sshKey];
if (sshKeys.length === 0 && interactive) {
    for (;;) {
        const key = await input({
            message: 'SSH public key to add (empty to finish)',
            validate: async (answer) => answer.trim() ? await validateSshKey(answer.trim()) ?? true : true,
        });

        if (!key.trim()) break;
        sshKeys.push(key.trim());
    }
}

logger.info(`Adding ${name}...`);
await run`adduser --disabled-password --comment ${''} ${name}`;
const { home } = (await getPasswdEntry(name))!;
await writeFileAsUser(name, home.join('.ssh/authorized_keys'), sshKeys.map((key) => `${key}\n`).join(''));
if (sudo) await run`usermod --append --groups sudo ${name}`;
// The name has no dot, which would make sudo skip the file; the temporary file replaceFile writes first has one.
if (nopasswd) await sudoersPath.replaceFile(`${name} ALL=(ALL:ALL) NOPASSWD: ALL\n`, 0o440);
if (docker) await run`usermod --append --groups docker ${name}`;
if (data) {
    await dataDir.makeDirectory(0o755);
    await run`chown ${name}: ${dataDir.value}`;
}

if (ownNginxSites) await run`chown --recursive ${name}: ${nginxSitesDir.value}`;
logger.success(`Added ${name}${sudo ? ` with sudo${nopasswd ? ' without a password' : ''}` : ''}${docker ? ', in the docker group' : ''}, ${sshKeys.length} SSH key${sshKeys.length === 1 ? '' : 's'}.`);
if (options.data && dataExists) logger.warn(`${dataDir.value} already exists and was left as it is.`);
if (sshKeys.length === 0) logger.warn(`${name} cannot log in until a key is added to ${home.value}/.ssh/authorized_keys.`);
if (sudo && !nopasswd) logger.warn(`${name} has no password, so sudo will refuse it until an administrator runs: passwd ${name}`);
