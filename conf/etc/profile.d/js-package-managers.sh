# shellcheck shell=sh

# Where the prefix in ~/.npmrc puts the commands of globally installed packages.
case ":${PATH}:" in
*":${HOME}/.local/npm/bin:"*) ;;
*) PATH="${HOME}/.local/npm/bin:${PATH}" ;;
esac
