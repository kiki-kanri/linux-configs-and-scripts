import { Path } from '@kikiutils/shared/classes/path';

const repoDir = new Path(import.meta.dir, '..', '..', '..');

export const acme = { bin: new Path('/root/.acme.sh/acme.sh') };

export const apt = {
    keyrings: new Path('/etc/apt/keyrings'),
    sources: new Path('/etc/apt/sources.list.d'),
};

export const fail2ban = { sshdJail: new Path('/etc/fail2ban/jail.d/20-sshd.local') };

export const nginx = { bin: new Path('/usr/sbin/nginx') };

export const repo = {
    bin: repoDir.join('bin'),
    conf: repoDir.join('conf'),
};

export const system = {
    localBin: new Path('/usr/local/bin'),
    sudoers: new Path('/etc/sudoers.d'),
    systemdSysctl: new Path('/usr/lib/systemd/systemd-sysctl'),
};
