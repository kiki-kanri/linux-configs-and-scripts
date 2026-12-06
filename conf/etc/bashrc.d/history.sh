# shellcheck shell=bash

HISTTIMEFORMAT='%F %T '

# Each command is written as it finishes rather than when the shell exits, so sessions open at the same time keep
# one another's commands and a dropped connection loses none. Without histappend the exit would still overwrite the
# file with this shell's list alone.
shopt -s histappend
# Appended as its own entry: a hook already there may read $?, which a command put in front of it would reset.
if [[ "${PROMPT_COMMAND[*]-}" != *'history -a'* ]]; then
    PROMPT_COMMAND+=('history -a')
fi
