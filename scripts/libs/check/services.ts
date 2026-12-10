import { X509Certificate } from 'node:crypto';

import { execaParsed } from '@kikiutils/scripts-kit/exec';
import { Path } from '@kikiutils/shared/classes/path';

import * as paths from '../../constants/paths';

import type { CheckResult } from './result';
import {
    fail,
    ok,
    warn,
} from './result';

const certsDir = new Path('/etc/nginx/certs');
const dayMs = 24 * 60 * 60 * 1000;

async function checkCertificates() {
    const results: CheckResult[] = [];
    if (!await certsDir.exists()) return results;
    const now = Date.now();
    for (const domain of await certsDir.readdir()) {
        const certPath = certsDir.join(domain, 'ecc', 'cert.pem');
        const data = await certPath.readFileIfExists();
        if (!data) continue;
        const certificate = new X509Certificate(data);
        const notBefore = Date.parse(certificate.validFrom);
        const notAfter = Date.parse(certificate.validTo);
        const daysLeft = Math.floor((notAfter - now) / dayMs);
        // acme.sh renews with a third of the lifetime left, so less than a quarter means renewals are failing.
        if (notAfter <= now) results.push(fail(`The certificate for ${domain} expired on ${certificate.validTo}; see ~/.acme.sh/acme.sh.log, or rerun scripts/issue/acme-cert/index.ts.`));
        else if (notAfter - now < (notAfter - notBefore) / 4) results.push(warn(`The certificate for ${domain} expires in ${daysLeft} days and has not been renewed; see ~/.acme.sh/acme.sh.log.`));
        else results.push(ok(`The certificate for ${domain} is valid for ${daysLeft} more days.`));
    }

    if (results.length > 0 && !(await execaParsed({ reject: false })`crontab -l`).stdout.includes('acme.sh')) {
        results.push(warn('root has no acme.sh cron job, so certificates are not renewed; rerun scripts/install/acme.ts.'));
    }

    return results;
}

async function checkFail2ban(nginxInstalled: boolean) {
    if (!Bun.which('fail2ban-client')) return [];
    if (!await isActive('fail2ban.service')) return [warn('Fail2Ban is installed but not running; see journalctl -u fail2ban.')];
    const { stdout } = await execaParsed`fail2ban-client status`;
    const jails = /Jail list:\s*(.*)/.exec(stdout)?.[1]?.split(/,\s*/) ?? [];
    const expected = [
        'recidive',
        'sshd',
        ...nginxInstalled
            ? [
                'nginx-botsearch',
                'nginx-http-auth',
            ]
            : [],
    ];

    const missing = expected.filter((jail) => !jails.includes(jail));
    if (missing.length > 0) return [warn(`Fail2Ban jails not running: ${missing.join(', ')}; rerun scripts/security/fail2ban.ts.`)];
    return [ok(`Fail2Ban jails running: ${jails.join(', ')}.`)];
}

async function checkNginx() {
    const { failed, stderr } = await execaParsed({ reject: false })`${paths.nginx.bin.value} -t -q`;
    if (failed) return [fail(`nginx rejects its configuration, so the next reload or restart fails: ${stderr}`)];
    if (!await isActive('nginx.service')) return [warn('nginx is installed but not running; see journalctl -u nginx.')];
    return [ok('nginx runs and accepts its configuration.')];
}

export async function checkServices() {
    const results: CheckResult[] = [];
    const { stdout: failedUnits } = await execaParsed`systemctl --failed --plain --no-legend --no-pager`;
    const units = failedUnits.split('\n').filter(Boolean).map((line) => line.split(/\s+/)[0]!);
    if (units.length > 0) results.push(warn(`Failed units: ${units.join(', ')}; see systemctl status <unit>.`));
    else results.push(ok('No failed units.'));

    const nginxInstalled = await paths.nginx.bin.exists();
    results.push(...await checkFail2ban(nginxInstalled));
    if (nginxInstalled) results.push(...await checkNginx());
    results.push(...await checkCertificates());
    return results;
}

async function isActive(unit: string) {
    return (await execaParsed({ reject: false })`systemctl is-active ${unit}`).stdout === 'active';
}
