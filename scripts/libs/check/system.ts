import { uptime } from 'node:os';

import { execaParsed } from '@kikiutils/scripts-kit/exec';
import { Path } from '@kikiutils/shared/classes/path';
import { objectEntries } from 'ts-extras';

import { readSshdConfig } from '../sshd';
import { readAppliedScripts } from '../state';

import type { CheckResult } from './result';
import {
    info,
    ok,
    warn,
} from './result';

const diskUsageLimit = 90;
const rebootRequiredPath = new Path('/run/reboot-required');
// Written by the hooks in conf/etc/apt/apt.conf.d/99-linux-configs-updates.
const securityUpdatesPath = new Path('/var/lib/misc/linux-configs-security-updates');

async function checkDisks() {
    // Local file systems that hold data; the pseudo ones are full by design or live in memory.
    const { stdout } = await execaParsed`df --local --output=pcent,target -x tmpfs -x devtmpfs -x overlay -x squashfs -x efivarfs`;
    const full = stdout.split('\n').slice(1).map((line) => line.trim().split(/\s+/)).filter(([usage]) => Number.parseInt(usage!) >= diskUsageLimit);
    if (full.length > 0) return [warn(`File systems at least ${diskUsageLimit}% full: ${full.map(([usage, target]) => `${target} ${usage}`).join(', ')}.`)];
    return [ok(`Every file system is below ${diskUsageLimit}% full.`)];
}

async function checkSshd() {
    // With passwords off, PermitRootLogin yes only lets root in with a key.
    if ((await readSshdConfig()).get('passwordauthentication')![0] === 'yes') return [warn('sshd accepts passwords; rerun scripts/security/ssh.ts to turn them off once every account has a key.')];
    return [ok('sshd accepts keys only.')];
}

export async function checkSystem() {
    const results: CheckResult[] = [];
    const securityUpdates = Number((await securityUpdatesPath.readFileIfExists('utf8'))?.trim() ?? 0);
    if (securityUpdates > 0) results.push(warn(`${securityUpdates} security updates waiting; install them with apt upgrade.`));
    else results.push(ok('No security updates waiting.'));

    const rebootPackages = await rebootRequiredPath.withName('reboot-required.pkgs').readFileIfExists('utf8');
    if (await rebootRequiredPath.exists()) results.push(info(`Packages wait for a reboot${rebootPackages ? `: ${[...new Set(rebootPackages.trim().split('\n'))].join(', ')}` : ''}.`));

    // The tuning scripts install settings that apply at the next boot.
    const bootTime = Date.now() - uptime() * 1000;
    const pending = objectEntries(await readAppliedScripts()).filter(([script, { time }]) => script.startsWith('tuning/') && Date.parse(time) > bootTime).map(([script]) => script);
    if (pending.length > 0) results.push(info(`Installed since the last boot and not in effect until the next: ${pending.join(', ')}.`));

    const { stdout: synchronized } = await execaParsed`timedatectl show --property=NTPSynchronized --value`;
    if (synchronized === 'yes') results.push(ok('The clock is synchronized.'));
    else results.push(warn('The clock is not synchronized; see timedatectl timesync-status.'));

    results.push(...await checkDisks());
    if (!(await new Path('/proc/swaps').readFile('utf8')).trim().includes('\n')) results.push(info('No swap; scripts/system/swap.ts adds a swap file.'));
    results.push(...await checkSshd());
    return results;
}
