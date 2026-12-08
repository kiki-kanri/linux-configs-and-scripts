# shellcheck shell=sh

# Debian leaves the sbin directories off the PATH of regular users.
for _dir in /usr/local/sbin /usr/sbin /sbin; do
    case ":${PATH}:" in
    *":${_dir}:"*) ;;
    *) PATH="${PATH}:${_dir}" ;;
    esac
done
unset _dir

# root's ~/.profile, unlike the one regular users get, does not add this.
if [ "$(id -u)" -eq 0 ]; then
    case ":${PATH}:" in
    *":${HOME}/.local/bin:"*) ;;
    *) PATH="${HOME}/.local/bin:${PATH}" ;;
    esac
fi
