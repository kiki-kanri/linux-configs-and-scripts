import {
    projectDir,
    scriptsDir,
} from '@kikiutils/scripts-kit/constants/paths';
import { Path } from '@kikiutils/shared/classes/path';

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
    bin: projectDir.join('bin'),
    conf: projectDir.join('conf'),
    dir: projectDir,
    scripts: scriptsDir,
};

export const ufw = {
    afterRules: new Path('/etc/ufw/after.rules'),
    after6Rules: new Path('/etc/ufw/after6.rules'),
};

export const system = {
    localBin: new Path('/usr/local/bin'),
    sudoers: new Path('/etc/sudoers.d'),
};
