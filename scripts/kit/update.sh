#!/usr/bin/env bash

set -euo pipefail
shopt -s inherit_errexit

SCRIPT_DIR="$(cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "${SCRIPT_DIR}"

# Pulls the latest dist into the downstream repository, wherever the subtree is mounted.
TOP_DIR="$(git rev-parse --show-toplevel)"
cd "${TOP_DIR}"
# git subtree has no --no-edit; this keeps the default merge message without opening an editor.
GIT_MERGE_AUTOEDIT=no git subtree pull --prefix "${SCRIPT_DIR#"${TOP_DIR}/"}" https://github.com/kikiutils/scripts-kit dist --squash
