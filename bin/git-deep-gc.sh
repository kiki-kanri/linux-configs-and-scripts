#!/usr/bin/env bash

# Installed alone to /usr/local/bin by scripts/install/bin.ts, so it cannot use anything from the repository.

set -euo pipefail
shopt -s inherit_errexit

# Functions
log_info() {
    printf '[git-deep-gc] INFO: %s\n' "$*"
}

log_warn() {
    printf '[git-deep-gc] WARN: %s\n' "$*" >&2
}

log_error() {
    printf '[git-deep-gc] ERROR: %s\n' "$*" >&2
}

usage() {
    cat <<'USAGE'
Usage: git-deep-gc [-j|--jobs JOBS] [--prune-now] [DIRECTORY ...]

Recursively find Git repositories under each DIRECTORY (default: .) and run in parallel:
  git gc --aggressive

Linked worktrees and submodules are deduplicated by their shared Git object database.
Symlinked child directories are not followed. Repositories Git refuses to open, such as
those owned by another user, are reported and skipped.

Options:
  -j, --jobs JOBS  Maximum parallel GC jobs (default: min(CPU count, 4))
  --prune-now      Also remove unreachable objects immediately; stop Git writers first
  -h, --help       Show this help
USAGE
}

# Usage: resolve_common_dir DIR
# Prints the physical path of DIR's shared Git directory; on failure prints Git's error to stderr.
resolve_common_dir() {
    local common_dir

    common_dir="$(git -C "$1" rev-parse --path-format=absolute --git-common-dir)" || return 1
    (cd -P -- "${common_dir}" && pwd)
}

# Usage: add_repository CANDIDATE
add_repository() {
    local common_dir error_file

    error_file="${work_dir}/resolve-error"
    if ! common_dir="$(resolve_common_dir "$1" 2>"${error_file}")"; then
        log_warn "Skipped $1: $(head -n 1 -- "${error_file}")"
        return 0
    fi

    if [[ -z "${seen["${common_dir}"]:-}" ]]; then
        seen["${common_dir}"]=1
        repositories+=("${common_dir}")
    fi
}

# Usage: size_kib DIR
# du still prints the total, without what it cannot read, when part of DIR is unreadable, such as files a root-run Git left behind; those failures are Git's to report.
size_kib() {
    { du -sk -- "$1" 2>/dev/null || true; } | cut -f 1
}

# Usage: run_gc COMMON_DIR LOG_FILE
run_gc() {
    local common_dir="$1" log_file="$2"
    local gc_pid='' size_before size_after
    local -a gc_args=(--aggressive)

    # shellcheck disable=SC2329 # Invoked by the signal traps below.
    stop_gc() {
        trap '' HUP INT TERM
        if [[ -n "${gc_pid}" ]]; then
            # The process may have exited before signal delivery; still reap it.
            kill -TERM "${gc_pid}" 2>/dev/null || true
            wait "${gc_pid}" 2>/dev/null || true
        fi

        exit "$1"
    }

    trap 'stop_gc 129' HUP
    trap 'stop_gc 130' INT
    trap 'stop_gc 143' TERM

    if "${prune_now}"; then
        gc_args+=(--prune=now)
    fi

    size_before="$(size_kib "${common_dir}")"
    log_info "Running Git GC: ${common_dir}..."
    git --git-dir="${common_dir}" gc "${gc_args[@]}" >"${log_file}" 2>&1 &
    gc_pid="$!"
    if ! wait "${gc_pid}"; then
        trap - HUP INT TERM
        log_error "Git GC failed: ${common_dir}"
        sed 's/^/    /' -- "${log_file}" >&2
        return 1
    fi

    trap - HUP INT TERM
    size_after="$(size_kib "${common_dir}")"
    log_info "Git GC complete: ${common_dir} (${size_before} KiB -> ${size_after} KiB)"
}

# shellcheck disable=SC2329 # Invoked by main's signal traps.
terminate_children() {
    local pid

    trap '' HUP INT TERM
    if ((${#pids[@]} > 0)); then
        kill -TERM "${pids[@]}" 2>/dev/null || true
        for pid in "${pids[@]}"; do
            wait "${pid}" 2>/dev/null || true
        done
    fi

    exit "$1"
}

wait_for_one() {
    local completed_pid pid
    local -a remaining_pids=()

    if ! wait -n -p completed_pid "${pids[@]}"; then
        failed=1
    fi

    for pid in "${pids[@]}"; do
        if [[ "${pid}" != "${completed_pid}" ]]; then
            remaining_pids+=("${pid}")
        fi
    done

    pids=("${remaining_pids[@]}")
}

# Run
main() {
    local cpu_count jobs scan_directory scan_failed directory marker candidate index
    local -a directories=() git_env_vars=() scan_directories=()

    # Read by the functions above through dynamic scoping.
    local prune_now=false failed work_dir
    local -a repositories=() pids=()
    local -A seen=()

    # A variable such as GIT_DIR or GIT_OBJECT_DIRECTORY inherited from a hook or alias would point discovery and GC, including --prune=now, at another repository; CDPATH would send relative directories elsewhere.
    mapfile -t git_env_vars < <(git rev-parse --local-env-vars)
    unset CDPATH "${git_env_vars[@]}"

    cpu_count="$(nproc)"
    jobs=$((cpu_count > 4 ? 4 : cpu_count))
    while (($# > 0)); do
        case "$1" in
        -j | --jobs)
            if (($# < 2)); then
                log_error "$1 requires a positive integer"
                exit 2
            fi

            jobs="$2"
            shift 2
            ;;
        -h | --help)
            usage
            exit 0
            ;;
        --prune-now)
            prune_now=true
            shift
            ;;
        --)
            shift
            directories+=("$@")
            break
            ;;
        -*)
            log_error "Unsupported option: $1"
            exit 2
            ;;
        *)
            directories+=("$1")
            shift
            ;;
        esac
    done

    if [[ ! "${jobs}" =~ ^[1-9][0-9]*$ ]]; then
        log_error 'Jobs must be a positive integer'
        exit 2
    fi

    if ((${#directories[@]} == 0)); then
        directories=(.)
    fi

    for directory in "${directories[@]}"; do
        if [[ ! -d "${directory}" ]]; then
            log_error "Directory does not exist: ${directory}"
            exit 2
        fi

        if ! scan_directory="$(cd -P -- "${directory}" && pwd)"; then
            log_error "Cannot access directory: ${directory}"
            exit 2
        fi

        scan_directories+=("${scan_directory}")
    done

    work_dir="$(mktemp -d)"
    # Expanded now: an errexit inside main runs the trap after main's locals are gone.
    # shellcheck disable=SC2064
    trap "rm -rf -- $(printf '%q' "${work_dir}")" EXIT
    trap 'terminate_children 129' HUP
    trap 'terminate_children 130' INT
    trap 'terminate_children 143' TERM

    scan_failed=0
    if ! find "${scan_directories[@]}" \
        \( -name .git -print0 -prune \) -o \
        \( -type d -name '*.git' -print0 -prune \) -o \
        \( -type f -name config -print0 \) \
        >"${work_dir}/markers"; then
        log_error 'Scan completed with errors; processing the repositories found'
        scan_failed=1
    fi

    # A directory inside a repository also selects that repository.
    for directory in "${scan_directories[@]}"; do
        if git -C "${directory}" rev-parse --git-dir >/dev/null 2>&1; then
            add_repository "${directory}"
        fi
    done

    while IFS= read -r -d '' marker; do
        case "${marker##*/}" in
        .git)
            candidate="${marker%/*}"
            ;;
        config)
            # Only a bare repository's config sits next to HEAD and objects/.
            candidate="${marker%/*}"
            [[ -f "${candidate}/HEAD" && -d "${candidate}/objects" ]] || continue
            ;;
        *)
            candidate="${marker}"
            [[ -f "${candidate}/HEAD" || -e "${candidate}/.git" ]] || continue
            ;;
        esac

        add_repository "${candidate}"
    done <"${work_dir}/markers"

    if ((${#repositories[@]} == 0)); then
        log_info 'No Git repositories found'
        exit "${scan_failed}"
    fi

    log_info "Found ${#repositories[@]} object databases; jobs: ${jobs}"
    failed="${scan_failed}"
    for index in "${!repositories[@]}"; do
        run_gc "${repositories[index]}" "${work_dir}/gc-${index}.log" &
        pids+=("$!")
        if ((${#pids[@]} >= jobs)); then
            wait_for_one
        fi
    done

    while ((${#pids[@]} > 0)); do
        wait_for_one
    done

    exit "${failed}"
}

main "$@"
