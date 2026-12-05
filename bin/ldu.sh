#!/usr/bin/env bash

set -euo pipefail
shopt -s inherit_errexit

# Installed alone to /usr/local/bin by scripts/install/bin.ts, so it cannot use anything from the repository.
# Data-only output; no log messages.
(($# > 0)) || set -- .
du -had1 -- "$@" | sort -h | column -t -s $'\t'
