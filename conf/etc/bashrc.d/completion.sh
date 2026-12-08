# shellcheck shell=bash

# /etc/profile.d loads it for login shells only, and of the stock ~/.bashrc files Debian's for root does not load it.
if [[ -z "${BASH_COMPLETION_VERSINFO-}" && -r /usr/share/bash-completion/bash_completion ]] && ! shopt -oq posix; then
    # shellcheck source=/dev/null
    . /usr/share/bash-completion/bash_completion
fi
