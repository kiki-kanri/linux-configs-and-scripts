import { Path } from '@kikiutils/shared/classes/path';

export const prefixDir = new Path('/etc/nginx');

export const binPath = new Path('/usr/sbin/nginx');
/** Each domain's certificate files are in <domain>/ecc/. */
export const certsDir = prefixDir.join('certs');
export const domainsDir = prefixDir.join('domains');
export const mainConfPath = prefixDir.join('nginx.conf');
export const sslsDir = prefixDir.join('public/ssls');
