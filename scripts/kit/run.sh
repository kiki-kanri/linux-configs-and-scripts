#!/bin/sh

# Usage: run.sh BUN_ARGS...
# Runs the Bun release pinned in bun/, downloading it into the user cache on first use. When the first argument is a
# script file, the project's dependencies are installed first if they are missing or differ from bun.lock.
# Supports Ubuntu 24.04+, Debian 12+ (PVE 8+) and macOS; Windows uses run.ps1.
# POSIX sh because macOS ships Bash 3.2.

set -eu

# Functions
error() {
    printf 'scripts-kit: %s\n' "$*" >&2
    exit 1
}

# Usage: require_cmds CMD...
# Installs missing commands with apt on Linux. macOS ships them, so a missing one is an error there.
require_cmds() {
    missing=''
    for cmd in "$@"; do
        if ! command -v "${cmd}" >/dev/null 2>&1; then
            missing="${missing} ${cmd}"
        fi
    done
    if [ -z "${missing}" ]; then
        return 0
    fi

    case ${target} in
    darwin-*) error "Missing commands:${missing}" ;;
    esac
    printf 'scripts-kit: Installing%s...\n' "${missing}" >&2
    sudo=''
    if [ "$(id -u)" != 0 ]; then
        sudo=sudo
    fi
    # The package names match the command names.
    # shellcheck disable=SC2086 # Both lists are meant to split into words.
    ${sudo} apt-get update
    # shellcheck disable=SC2086
    ${sudo} apt-get install -y --no-install-recommends ${missing}
}

sha256() {
    case ${target} in
    darwin-*) shasum -a 256 ;;
    *) sha256sum ;;
    esac
}

# Usage: install_bun BIN_DIR
# Runs in a subshell so its traps remove the staging directory even on failure.
install_bun() (
    asset="bun-${target}.zip"
    expected=$(awk -v name="${asset}" '$2 == name { print $1 }' "${kit_dir}/bun/SHASUMS256.txt")
    case ${expected} in
    *[!0-9a-f]* | '') error "No SHA-256 for ${asset} in ${kit_dir}/bun/SHASUMS256.txt" ;;
    esac

    # Staging next to BIN_DIR keeps the final moves on one file system, so each is an atomic rename.
    mkdir -p -- "${1%/*}"
    tmp=$(mktemp -d "${1%/*}/.tmp.XXXXXXXXXX")
    trap 'rm -rf -- "${tmp}"' EXIT
    trap 'exit 129' HUP
    trap 'exit 130' INT
    trap 'exit 143' TERM

    require_cmds curl unzip
    printf 'scripts-kit: Downloading Bun %s (%s)...\n' "${version}" "${target}" >&2
    url="https://github.com/oven-sh/bun/releases/download/bun-v${version}/${asset}"
    curl -fsSL --proto '=https' --tlsv1.2 --retry 3 -o "${tmp}/${asset}" "${url}"
    actual=$(sha256 <"${tmp}/${asset}")
    actual=${actual%% *}
    if [ "${actual}" != "${expected}" ]; then
        error "SHA-256 mismatch for ${asset}: expected ${expected}, got ${actual}"
    fi

    unzip -q "${tmp}/${asset}" -d "${tmp}"
    bin="${tmp}/bun-${target}/bun"
    chmod 0755 "${bin}"
    # Also catches a build the CPU cannot run.
    actual=$("${bin}" --version) || error "Downloaded Bun does not run on this machine: ${target}"
    if [ "${actual}" != "${version}" ]; then
        error "Downloaded Bun reports version ${actual}, expected ${version}"
    fi

    # Bun acts as bunx when invoked by that name. bun is moved last because its presence marks a complete install.
    ln -s bun "${tmp}/bunx"
    mkdir -p -- "$1"
    mv -f -- "${tmp}/bunx" "$1/bunx"
    mv -f -- "${bin}" "$1/bun"
)

# Run
kit_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd -P)
version=$(cat -- "${kit_dir}/bun/version")
case ${version} in
*[!0-9A-Za-z.-]* | '') error "Invalid Bun version in ${kit_dir}/bun/version: ${version}" ;;
esac

case $(uname -ms) in
'Darwin arm64') target=darwin-aarch64 ;;
'Darwin x86_64')
    target=darwin-x64
    # A shell under Rosetta 2 can run the native build.
    if [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || :)" = 1 ]; then
        target=darwin-aarch64
    fi
    ;;
'Linux aarch64' | 'Linux arm64') target=linux-aarch64 ;;
'Linux x86_64') target=linux-x64 ;;
*) error "Unsupported platform: $(uname -ms). On Windows, use run.ps1" ;;
esac

# The default x64 builds require AVX2, which older CPUs and some VM CPU types (such as PVE's default) lack.
case ${target} in
darwin-x64)
    if ! sysctl -n machdep.cpu.leaf7_features 2>/dev/null | grep -q AVX2; then
        target="${target}-baseline"
    fi
    ;;
linux-x64)
    if ! grep -qw avx2 /proc/cpuinfo; then
        target="${target}-baseline"
    fi
    ;;
esac

case ${target} in
darwin-*)
    [ -n "${HOME:-}" ] || error 'HOME is not set'
    cache_dir="${HOME}/Library/Caches"
    ;;
*)
    # The XDG spec ignores a relative path.
    case ${XDG_CACHE_HOME:-} in
    /*) cache_dir=${XDG_CACHE_HOME} ;;
    *)
        [ -n "${HOME:-}" ] || error 'HOME is not set'
        cache_dir="${HOME}/.cache"
        ;;
    esac
    ;;
esac

bin_dir="${cache_dir}/scripts-kit/bun/${version}-${target}"
if [ ! -x "${bin_dir}/bun" ]; then
    install_bun "${bin_dir}"
fi

# Only Bun's child processes see this PATH, so nested bun and bunx calls use the same release.
PATH="${bin_dir}${PATH:+:${PATH}}"
export PATH

# Running a script file installs the project's dependencies when they are missing or differ from bun.lock, such as on a
# fresh clone or after a pull. The search for bun.lock stops at the repository root, so a project above it is never used.
project_dir=${kit_dir}
while [ "${project_dir}" != / ] && [ ! -f "${project_dir}/bun.lock" ] && [ ! -e "${project_dir}/.git" ]; do
    project_dir=$(dirname -- "${project_dir}")
done

if [ -f "${project_dir}/bun.lock" ]; then
    # A copy of the lockfile the dependencies were installed from; node_modules has no reliable marker of its own.
    installed_lock="${project_dir}/node_modules/.scripts-kit-lock"
    if [ ! -f "${1:-}" ]; then
        # Any other Bun command, such as install, may change the dependencies, so the copy no longer describes them.
        rm -f -- "${installed_lock}"
    elif ! cmp -s -- "${project_dir}/bun.lock" "${installed_lock}"; then
        printf 'scripts-kit: Installing dependencies...\n' >&2
        # To stderr, so the output of the script stays the only thing on stdout.
        (cd -- "${project_dir}" && "${bin_dir}/bun" install --frozen-lockfile) >&2
        # Removed first: a copy left by a run under sudo cannot be overwritten, only unlinked.
        rm -f -- "${installed_lock}"
        cp -- "${project_dir}/bun.lock" "${installed_lock}"
    fi
fi

exec "${bin_dir}/bun" "$@"
