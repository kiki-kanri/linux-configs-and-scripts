import { Path } from '@kikiutils/shared/classes/path';

export * as nginx from './nginx';
export * as repo from './repo';
export * as system from './system';
export * as ufw from './ufw';

export const acmeBinPath = new Path('/root/.acme.sh/acme.sh');
export const fail2banSshdJailPath = new Path('/etc/fail2ban/jail.d/20-sshd.local');
