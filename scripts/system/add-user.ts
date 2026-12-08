// Usage: sudo scripts/kit/run.sh scripts/system/add-user.ts [name] [--sudo] [--nopasswd] [--ssh-key <key>...] [--data] [--own-nginx-sites] [--yes]

import { Command } from '@commander-js/extra-typings';
import {
    confirm,
    input,
} from '@inquirer/prompts';
import { logger } from '@kikiutils/scripts-kit/logger';
import { Path } from '@kikiutils/shared/classes/path';
import { execa } from 'execa';

import * as paths from '../constants/paths';
import {
    execaParsed,
    run,
} from '../libs/exec';
import {
    makeDirectory,
    replaceFile,
} from '../libs/fs';
import { resolveValue } from '../libs/prompt';
import { assertRoot } from '../libs/system';

const dataDir = new Path('/data');
const nginxSitesDir = new Path('/etc/nginx/domains');

const program = new Command()
    .description('Adds a regular user that logs in with SSH keys only: the account has no password. Optionally grants sudo, creates /data for it, and gives it the nginx site configurations. A terminal is asked for whatever the options leave open.')
    .argument('[name]', 'the user to add; without it, a terminal asks')
    .option('--sudo', 'add the user to the sudo group')
    .option('--nopasswd', 'let the user run sudo without a password; implies --sudo')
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
for (const database of [
    'passwd',
    'group',
]) {
    if ((await execa({ reject: false })`getent ${database} ${name}`).exitCode === 0) throw new Error(`${name} is already in ${database}; choose another name.`);
}

// adduser would reuse a home directory userdel left behind, with its keys.
if (await new Path('/home', name).exists()) throw new Error(`/home/${name} already exists; remove it or choose another name.`);
// sudo would apply rules left from an earlier account of this name, without any option here.
for (const path of [
    paths.system.sudoers.join(name),
    paths.system.sudoers.join(`90-${name}`),
]) {
    if (await path.exists()) throw new Error(`${path.value} already exists; remove it or choose another name.`);
}

if (options.ownNginxSites && !await nginxSitesDir.isDirectory()) throw new Error(`${nginxSitesDir.value} does not exist; install nginx with scripts/install/nginx.ts first, or leave out --own-nginx-sites.`);
for (const [index, key] of options.sshKey.entries()) {
    const error = await validateSshKey(key);
    // Without the value, which could be a private key pasted by mistake.
    if (error) throw new Error(`--ssh-key number ${index + 1}: ${error}`);
}

const sudo = options.nopasswd || await ask(options.sudo, `Add ${name} to the sudo group?`);
if (sudo && !await paths.system.sudoers.isDirectory()) throw new Error(`${paths.system.sudoers.value} does not exist; install sudo first, or leave out sudo.`);
const nopasswd = sudo && await ask(options.nopasswd, `Let ${name} run sudo without a password?`);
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
const home = (await execaParsed`getent passwd ${name}`).stdout.split(':')[5]!;
// As the user, so nothing in the new home directory can redirect a write made as root.
await execa({ input: sshKeys.map((key) => `${key}\n`).join('') })`runuser -u ${name} -- sh -c ${'umask 077 && mkdir -p -- "$1/.ssh" && cat >"$1/.ssh/authorized_keys"'} sh ${home}`;
if (sudo) await run`usermod --append --groups sudo ${name}`;
// The name has no dot, which would make sudo skip the file; the temporary file replaceFile writes first has one.
if (nopasswd) await replaceFile(paths.system.sudoers.join(name), `${name} ALL=(ALL:ALL) NOPASSWD: ALL\n`, 0o440);
if (data) {
    await makeDirectory(dataDir, 0o755);
    await run`chown ${name}: ${dataDir.value}`;
}

if (ownNginxSites) await run`chown --recursive ${name}: ${nginxSitesDir.value}`;
logger.success(`Added ${name}${sudo ? ` with sudo${nopasswd ? ' without a password' : ''}` : ''}, ${sshKeys.length} SSH key${sshKeys.length === 1 ? '' : 's'}.`);
if (options.data && dataExists) logger.warn(`${dataDir.value} already exists and was left as it is.`);
if (sshKeys.length === 0) logger.warn(`${name} cannot log in until a key is added to ${home}/.ssh/authorized_keys.`);
if (sudo && !nopasswd) logger.warn(`${name} has no password, so sudo will refuse it until an administrator runs: passwd ${name}`);
