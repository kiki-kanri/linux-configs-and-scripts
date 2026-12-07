#!/usr/bin/env bash

# Sets up a new host, or brings one that was set up before to the current state. The command to run it is in
# README.md. Everything past getting the repository onto the host is in scripts/bootstrap.ts.

set -euo pipefail
shopt -s inherit_errexit

# Constants/Variables
readonly REPO_URL='https://github.com/kiki-kanri/linux-configs-and-scripts'
readonly REPO_DIR='/scripts/linux-configs-and-scripts'

# Run
if [[ "$(id -u)" != 0 ]]; then
    echo 'Root is required; rerun with sudo.' >&2
    exit 1
fi

apt-get update
apt-get install -y ca-certificates git

install -d -m 755 "$(dirname "${REPO_DIR}")"
if [[ -d "${REPO_DIR}/.git" ]]; then
    git -C "${REPO_DIR}" pull --ff-only
else
    git clone "${REPO_URL}" "${REPO_DIR}"
fi

cd "${REPO_DIR}"
./modify-files-permissions.sh
exec scripts/kit/run.sh scripts/bootstrap.ts
