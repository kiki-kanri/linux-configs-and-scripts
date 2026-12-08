// Usage: scripts/kit/run.sh scripts/install/rust-tools.ts

import { Command } from '@commander-js/extra-typings';
import { logger } from '@kikiutils/scripts-kit/logger';

import { run } from '../libs/exec';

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

if (!Bun.which('cargo')) throw new Error('cargo is missing; install Rust with rustup first.');
if (!Bun.which('cc')) throw new Error('No C compiler for the crates built from source; install build-essential (apt-get install build-essential) first.');

if (Bun.which('cargo-binstall')) {
    logger.info('Updating cargo-binstall...');
    await run`cargo binstall --no-confirm --disable-strategies quick-install cargo-binstall`;
} else {
    // Built once from crates.io: its releases carry minisign signatures, not checksums this script could verify.
    logger.info('Building cargo-binstall...');
    await run`cargo install --locked cargo-binstall`;
}

logger.info('Installing the tools with release binaries...');
// quick-install serves binaries built by a third party; without an upstream binary, binstall builds from source.
await run`cargo binstall --no-confirm --locked --disable-strategies quick-install ${prebuiltCrates}`;

logger.info('Building the tools without release binaries...');
await run`cargo install --locked ${sourceCrates}`;

logger.info('Clearing the Cargo download caches...');
await run`cargo cache --remove-dir all`;
logger.success('Cargo tools installed.');
