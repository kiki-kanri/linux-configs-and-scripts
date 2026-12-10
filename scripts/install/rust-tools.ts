// Usage: scripts/kit/run.sh scripts/install/rust-tools.ts

import { Command } from '@commander-js/extra-typings';
import { installCargoTools } from '@kikiutils/scripts-kit/cargo';
import { run } from '@kikiutils/scripts-kit/exec';
import { logger } from '@kikiutils/scripts-kit/logger';

// Each publishes binaries with its releases. Not built here: none gains from being compiled for this machine's CPU.
const prebuiltCrates = [
    'cargo-audit',
    'cargo-deny',
    'cargo-dylint',
    'cargo-llvm-cov',
    'cargo-semver-checks',
    'cargo-shear',
    'cargo-zigbuild',
    'dylint-link',
    'kache',
    'release-plz',
];

// No release binaries binstall can use: jscpd's crate metadata names a binary path its archives do not have.
const sourceCrates = [
    'cargo-cache',
    'cargo-edit',
    'jscpd',
];

new Command().description('Installs or updates the recommended Cargo tools for the current user: release binaries through cargo-binstall where upstream publishes them, the rest built from crates.io. Run as the user whose ~/.cargo gets them.').parse();

await installCargoTools({
    prebuilt: prebuiltCrates,
    source: sourceCrates,
});

logger.info('Clearing the Cargo download caches...');
await run`cargo cache --remove-dir all`;
logger.success('Cargo tools installed.');
