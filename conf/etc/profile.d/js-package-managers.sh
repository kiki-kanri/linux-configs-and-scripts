# shellcheck shell=sh

# Bun's runtime commands do not read the global bunfig, so its telemetry setting does not reach them.
export DO_NOT_TRACK=1

# Where the prefix in ~/.npmrc puts the commands of globally installed packages.
case ":${PATH}:" in
*":${HOME}/.local/npm/bin:"*) ;;
*) PATH="${HOME}/.local/npm/bin:${PATH}" ;;
esac
