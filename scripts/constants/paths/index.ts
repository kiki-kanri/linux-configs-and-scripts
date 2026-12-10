import { Path } from '@kikiutils/shared/classes/path';

const repoDir = new Path(import.meta.dir, '..', '..', '..');

export const acme = { bin: new Path('/root/.acme.sh/acme.sh') };

export const fail2ban = { sshdJail: new Path('/etc/fail2ban/jail.d/20-sshd.local') };

const nginxDir = new Path('/etc/nginx');
export const nginx = {
    bin: new Path('/usr/sbin/nginx'),
    /** Each domain's certificate files are in <domain>/ecc/. */
    certs: nginxDir.join('certs'),
    dir: nginxDir,
    domains: nginxDir.join('domains'),
    ssls: nginxDir.join('public/ssls'),
};

export const repo = {
    bin: repoDir.join('bin'),
    conf: repoDir.join('conf'),
    dir: repoDir,
    scripts: repoDir.join('scripts'),
};

export const ufw = {
    afterRules: new Path('/etc/ufw/after.rules'),
    after6Rules: new Path('/etc/ufw/after6.rules'),
};

export const system = {
    localBin: new Path('/usr/local/bin'),
    sudoers: new Path('/etc/sudoers.d'),
    systemdSysctl: new Path('/usr/lib/systemd/systemd-sysctl'),
};
