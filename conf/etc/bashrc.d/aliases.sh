# shellcheck shell=bash

alias dir='dir --color=auto'
alias egrep='egrep --color=auto'
alias fgrep='fgrep --color=auto'
alias grep='grep --color=auto'
alias vdir='vdir --color=auto'

# The date format is given here since lsd only reads its configuration from the home directory.
alias l="lsd --color=auto --date '+%Y-%m-%d %H:%M:%S' -lA"
alias ll="lsd --color=auto --date '+%Y-%m-%d %H:%M:%S' -l"
alias ls='lsd --color=auto'

# Ask before overwriting or removing.
alias cp='cp -i'
alias mv='mv -i'
alias rm='rm -i'
