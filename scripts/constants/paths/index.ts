import { Path } from '@kikiutils/shared/classes/path';

const repoDir = new Path(import.meta.dir, '..', '..', '..');

export const acme = { bin: new Path('/root/.acme.sh/acme.sh') };

export const repo = {
    bin: repoDir.join('bin'),
    conf: repoDir.join('conf'),
};

export const system = {
    localBin: new Path('/usr/local/bin'),
    systemdSysctl: new Path('/usr/lib/systemd/systemd-sysctl'),
};
