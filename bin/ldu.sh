#!/usr/bin/env bash

# Installed alone to /usr/local/bin by scripts/install/bin.ts, so it cannot use anything from the repository.

set -euo pipefail
shopt -s inherit_errexit

du -had1 -- "$@" | sort -h | column -t -s $'\t'
