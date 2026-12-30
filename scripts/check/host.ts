// Usage: sudo scripts/kit/run.sh scripts/check/host.ts

import { Command } from '@commander-js/extra-typings';
import { logger } from '@kikiutils/scripts-kit/logger';
import { assertRoot } from '@kikiutils/scripts-kit/system';

import {
    checkAppliedScripts,
    checkInstalledFiles,
} from '../libs/check/applied';
import { checkFirewall } from '../libs/check/firewall';
import type { CheckResult } from '../libs/check/result';
import { checkServices } from '../libs/check/services';
import { checkSystem } from '../libs/check/system';
import { readAppliedScripts } from '../libs/state';

const counts = {
    fail: 0,
    info: 0,
    ok: 0,
    warn: 0,
};

new Command().description('Checks the host without changing it: whether the setup scripts ran at the repository\'s current version, whether installed files match the repository, the firewall against what listens and what Docker publishes, services, certificates and system state. Exits with 1 when a check fails; warnings and notes do not affect the exit code.').parse();

async function report(title: string, check: Promise<CheckResult[]>) {
    logger.info(`== ${title}`);
    for (const { level, message } of await check) {
        counts[level]++;
        if (level === 'fail') logger.error(message);
        else if (level === 'info') logger.info(message);
        else if (level === 'ok') logger.success(message);
        else logger.warn(message);
    }
}

assertRoot();
const applied = await readAppliedScripts();
await report('Scripts', checkAppliedScripts(applied));
await report('Installed files', checkInstalledFiles(applied));
await report('Firewall', checkFirewall());
await report('Services', checkServices());
await report('System', checkSystem(applied));
const summary = `${counts.fail} failed, ${counts.warn} warnings, ${counts.info} notes.`;
if (counts.fail > 0) throw new Error(`${summary} Fix the failed checks above, then rerun.`);
logger.success(summary);
