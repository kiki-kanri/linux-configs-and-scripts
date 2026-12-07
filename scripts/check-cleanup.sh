#!/usr/bin/env bash

# Temporary: checks a host after the migration from the old scripts. Read-only; run as root with
# `bash scripts/check-cleanup.sh`. Each item prints OK, FAILED with the reason, or PENDING when the setting was
# installed after the last boot and only applies at the next one.

set -euo pipefail
shopt -s inherit_errexit

if [[ "$(id -u)" != 0 ]]; then
    echo 'Run as root: fail2ban-client and sshd -T need it.' >&2
    exit 1
fi

boot_time="$(date -d "$(uptime -s)" +%s)"

ok() {
    printf 'OK       %s\n' "$1"
}

failed() {
    printf 'FAILED   %s\n' "$1"
    printf '%s\n' "${2%$'\n'}" | sed 's/^/           /'
}

# Nothing is wrong, but the administrator has something to look at.
notice() {
    printf 'NOTICE   %s\n' "$1"
    printf '%s\n' "${2%$'\n'}" | sed 's/^/           /'
}

report() {
    if [[ -z "$2" ]]; then
        ok "$1"
    else
        failed "$1" "$2"
    fi
}

# For settings that apply at boot: a mismatch is only pending while the configuration is newer than the boot.
report_boot() {
    local name="$1" config="$2" out="$3"

    if [[ -z "${out}" ]]; then
        ok "${name}"
    elif [[ -e "${config}" && "$(stat -c %Y "${config}")" -gt "${boot_time}" ]]; then
        printf 'PENDING  %s (reboot to apply)\n' "${name}"
    else
        failed "${name}" "${out}"
    fi
}

# Prints one line per sysctl whose value differs; arguments are key=value pairs.
check_sysctls() {
    local pair value

    for pair in "$@"; do
        value="$(sysctl -n "${pair%%=*}" 2>&1)" || true
        if [[ "${value}" != "${pair#*=}" ]]; then
            printf '%s is %s, expected %s\n' "${pair%%=*}" "${value}" "${pair#*=}"
        fi
    done
}

report 'no failed units' "$(systemctl --failed --no-legend --plain)"

# Fail2Ban
out=''
state="$(systemctl is-active fail2ban)" || true
if [[ "${state}" != active ]]; then
    out="fail2ban is ${state}"
else
    jails="$(fail2ban-client status | sed -n 's/.*Jail list:[[:space:]]*//p')" || true
    for jail in sshd recidive; do
        [[ ", ${jails}," == *", ${jail},"* ]] || out+="jail missing: ${jail}"$'\n'
    done
fi
report 'Fail2Ban is active with the sshd and recidive jails' "${out}"

jail_ports="$(sed -n 's/^port = //p' /etc/fail2ban/jail.d/20-sshd.local 2>/dev/null | tr ',' '\n' | sort -u | paste -sd,)" || true
# sshd -T needs this directory; on Ubuntu it only appears with the first connection.
install -d -m 755 /run/sshd
sshd_ports="$(sshd -T 2>/dev/null | sed -n 's/^listenaddress .*:\([0-9]*\)$/\1/Ip' | sort -u | paste -sd,)" || true
out=''
if [[ -z "${sshd_ports}" || "${jail_ports}" != "${sshd_ports}" ]]; then
    out="jail: ${jail_ports:-none}; sshd: ${sshd_ports:-unreadable}; rerun scripts/security/fail2ban.ts"
fi
report 'sshd jail ports match sshd' "${out}"

# Files of earlier versions
out=''
for path in /etc/sysctl.d/99-disable-ipv6.conf /etc/sysctl.d/disable-ipv6.conf /etc/sysctl.d/99-db-tuning.conf \
    /etc/sysctl.d/99-zz-database.conf /etc/tmpfiles.d/99-zz-database.conf \
    /etc/systemd/system/thp-tuning.service /etc/systemd/system/setup-thp.service \
    /etc/systemd/system/disable-thp.service /etc/vim/vimrc.d/indentation.vim /etc/vim/vimrc.d/options.vim \
    /etc/vim/vimrc.d/workflow.vim /etc/profile.d/99-node-security.sh /etc/profile.d/99-security-umask.sh \
    /scripts/cleanup-system.sh /scripts/create-user.sh /scripts/ensure-ssh-host-keys.sh /scripts/expand-disk-space.sh \
    /scripts/init.sh /scripts/libs/command.sh /scripts/libs/common.sh /scripts/libs/log.sh \
    /scripts/purge-all-data-and-shutdown.sh /scripts/remove-user.sh /scripts/upgrade-packages.sh \
    /etc/nginx/domains/default.conf /etc/nginx/public/proxies/websocket.conf /etc/nginx/public/ssls/example.conf \
    /etc/apparmor.d/usr.sbin.nginx /usr/lib/nginx/build-info /usr/lib/nginx/modules/ngx_http_geoip2_module.so \
    /usr/lib/nginx/modules/ngx_stream_geoip2_module.so /usr/local/sbin/update-cloudflare-nginx \
    /etc/fail2ban/jail.d/10-linux-configs-services.local /etc/nginx.bak /etc/nginx.bak.[0-9]*; do
    [[ ! -e "${path}" ]] || out+="still present: ${path}"$'\n'
done
if grep -rqs '^[[:space:]]*include[[:space:]]\+public/proxies/websocket\.conf;' /etc/nginx/domains; then
    out+='a site in /etc/nginx/domains still includes public/proxies/websocket.conf'$'\n'
fi
if grep -qs '^[^#]*ensure-ssh-host-keys\.sh' /etc/rc.local; then
    out+='/etc/rc.local still runs /scripts/ensure-ssh-host-keys.sh'$'\n'
fi
[[ -z "${out}" ]] || out+='run scripts/cleanup.ts'
report 'no legacy files' "${out}"

out=''
for pair in /etc/skel=755 /etc/skel/.bashrc=644 /etc/skel/.config=755 /etc/skel/.config/pnpm=755 /etc/skel/.profile=644; do
    [[ -e "${pair%%=*}" ]] || continue
    value="$(stat -c %a "${pair%%=*}")"
    [[ "${value}" == "${pair#*=}" ]] || out+="${pair%%=*} has mode ${value}, expected ${pair#*=}"$'\n'
done
[[ -z "${out}" ]] || out+='run scripts/cleanup.ts'
report '/etc/skel is readable by every user' "${out}"

out=''
old_files=''
# The same accounts as listLoginUsers in scripts/libs/users.ts.
while IFS=: read -r _ _ uid _ _ home shell; do
    [[ "${uid}" == 0 || ("${uid}" -ge 1000 && "${uid}" -lt 60000) ]] || continue
    [[ "${shell}" != */nologin && "${shell}" != */false ]] || continue
    if grep -qs 'lsd --color=auto' "${home}/.bashrc"; then
        out+="still the earlier versions' file: ${home}/.bashrc"$'\n'
    fi
    [[ "${uid}" == 0 || ! -e "${home}/.bashrc.old" ]] || old_files+="${home}/.bashrc.old"$'\n'
done < <(getent passwd)
grep -qs 'lsd --color=auto' /etc/skel/.bashrc && out+="still the earlier versions' file: /etc/skel/.bashrc"$'\n'
grep -qs 'CUDA Environment Variables' /etc/bash.bashrc && out+="still the earlier versions' file: /etc/bash.bashrc"$'\n'
grep -qs 'tabs -4\|/bin:/usr/local/sbin' /etc/profile && out+="still the earlier versions' file: /etc/profile"$'\n'
grep -qs 'HOME/\.local/bin' /root/.profile && out+="still the earlier versions' file: /root/.profile"$'\n'
[[ -z "${out}" ]] || out+='run scripts/cleanup.ts, then scripts/system/shell.ts'
report 'shell startup files are the distribution'"'"'s' "${out}"

# scripts/cleanup/shell-files.ts keeps what a host had added to a file it restored; nothing loads these.
for path in /etc/bash.bashrc.old /etc/profile.old /root/.bashrc.old /root/.profile.old; do
    [[ ! -e "${path}" ]] || old_files+="${path}"$'\n'
done
if [[ -n "${old_files}" ]]; then
    notice 'lines the restored shell startup files had before' \
        "${old_files}move what is still needed into the file beside it or into ~/.bashrc.d, then delete the .old file"
fi

out=''
if [[ ! -e /etc/ssh/sshd_config.d/00-linux-configs.conf ]]; then
    out='missing: /etc/ssh/sshd_config.d/00-linux-configs.conf; run scripts/security/ssh.ts'
elif grep -qiE '^[[:space:]]*Port[[:space:]]' /etc/ssh/sshd_config; then
    out='/etc/ssh/sshd_config sets Port; run scripts/cleanup.ts'
fi
report 'sshd port is set by the drop-in only' "${out}"

# The CVE-2026-98432 mitigation stays until the kernel is confirmed fixed, so its presence is not a failure; a
# half-installed one is. The MPTCP file is added by hand where security/kernel.ts replaced the old sysctl block.
cve_unit='/etc/systemd/system/cve-2026-98432.service'
cve_rules='/etc/nftables.d/cve-2026-98432.nft'
cve_sysctl='/etc/sysctl.d/99-zz-cve-2026-98432.conf'
if [[ -e "${cve_unit}" || -e "${cve_rules}" ]]; then
    out=''
    state="$(systemctl is-active cve-2026-98432.service)" || true
    [[ "${state}" == active ]] || out+="cve-2026-98432.service is ${state}"$'\n'
    # A running filter says nothing about the next boot, which needs both files and the unit enabled.
    for path in "${cve_unit}" "${cve_rules}"; do
        [[ -e "${path}" ]] || out+="missing: ${path}"$'\n'
    done

    state="$(systemctl is-enabled cve-2026-98432.service 2>/dev/null)" || true
    [[ "${state}" == enabled ]] || out+="cve-2026-98432.service is not enabled"$'\n'
    for family in inet bridge; do
        nft list table "${family}" cve_2026_98432 >/dev/null 2>&1 || out+="nft table not loaded: ${family} cve_2026_98432"$'\n'
    done

    mptcp="$(check_sysctls net.mptcp.enabled=0)"
    if [[ -n "${mptcp}" ]]; then
        out+="${mptcp}; add ${cve_sysctl}"$'\n'
    elif ! grep -qsE '^net\.mptcp\.enabled *= *0' /etc/sysctl.d/*.conf; then
        out+="net.mptcp.enabled is 0 only until the next boot; add ${cve_sysctl}"$'\n'
    fi

    if [[ -z "${out}" ]]; then
        printf 'INFO     CVE-2026-98432 mitigation active; remove it with scripts/cleanup.ts once the kernel is fixed\n'
    else
        failed 'CVE-2026-98432 mitigation is complete' "${out}"
    fi
elif [[ -e "${cve_sysctl}" ]]; then
    failed 'no CVE-2026-98432 mitigation left' "still present: ${cve_sysctl}; delete it"
else
    ok 'no CVE-2026-98432 mitigation left'
fi

# Current configuration
out=''
for path in /etc/sysctl.d/99-zz-kernel-security.conf /etc/sysctl.d/99-zz-memory.conf \
    /etc/sysctl.d/99-zz-network.conf /etc/tmpfiles.d/99-zz-memory.conf /etc/vim/vimrc.local \
    /etc/update-motd.d/9999-cat /etc/update-motd.d/97-security-updates \
    /etc/apt/apt.conf.d/99-linux-configs-updates /etc/systemd/system/ssh-host-keys.service; do
    [[ -e "${path}" ]] || out+="missing: ${path}"$'\n'
done
report 'configuration files installed' "${out}"

out=''
value="$(apt-config dump APT::Periodic::Unattended-Upgrade)" || true
[[ "${value}" == 'APT::Periodic::Unattended-Upgrade "0";' ]] || out="${value:-unset}; rerun scripts/install/base-packages.ts"
report 'automatic upgrades are off' "${out}"

report 'kernel security baseline applied' \
    "$(check_sysctls kernel.dmesg_restrict=1 kernel.kptr_restrict=2 kernel.unprivileged_bpf_disabled=2)"

report_boot 'network tuning in effect' /etc/sysctl.d/99-zz-network.conf \
    "$(check_sysctls net.ipv4.tcp_congestion_control=bbr net.core.default_qdisc=fq)"

out="$(check_sysctls vm.overcommit_memory=1)"
[[ -z "${out}" ]] || out+=$'\n'
thp='/sys/kernel/mm/transparent_hugepage'
for pair in enabled=always defrag=defer+madvise; do
    # The active choice is the bracketed one.
    value="$(sed 's/.*\[\(.*\)\].*/\1/' "${thp}/${pair%%=*}" 2>&1)" || true
    [[ "${value}" == "${pair#*=}" ]] || out+="THP ${pair%%=*} is ${value}, expected ${pair#*=}"$'\n'
done
value="$(cat "${thp}/khugepaged/max_ptes_none" 2>&1)" || true
[[ "${value}" == 0 ]] || out+="THP max_ptes_none is ${value}, expected 0"$'\n'
report_boot 'memory tuning in effect' /etc/tmpfiles.d/99-zz-memory.conf "${out}"

# Locale
out=''
# Newer releases keep it in /etc/locale.conf, which update-locale writes; an upgraded host can still have the old file.
locale_file='/etc/locale.conf'
[[ -e "${locale_file}" ]] || locale_file='/etc/default/locale'
grep -qsx 'LANG="\?en_US.UTF-8"\?' "${locale_file}" || out+='LANG is not en_US.UTF-8'$'\n'
# Both files, as scripts/cleanup.ts clears either.
extra="$(grep -shE '^(LANGUAGE|LC_ALL)=' /etc/locale.conf /etc/default/locale | sort -u | paste -sd' ')" || true
[[ -z "${extra}" ]] || out+="left by earlier versions: ${extra}; run scripts/cleanup.ts"$'\n'
report 'system locale' "${out}"

# MOTD
out=''
scripts="$(run-parts --test /etc/update-motd.d)" || true
for script in ${scripts}; do
    case "${script##*/}" in
    9999-cat | 97-security-updates | 98-fsck-at-reboot | 98-reboot-required) ;;
    *)
        # motd.ts also handles these two, which no package owns: a link made by landscape-common and an image-built file.
        if dpkg -S "${script}" >/dev/null 2>&1 || [[ "${script##*/}" == @(50-landscape-sysinfo|60-unminimize) ]]; then
            out+="still runs: ${script}; rerun scripts/system/motd.ts"$'\n'
        else
            out+="still runs: ${script} (owned by no package, so motd.ts leaves it; chmod -x it by hand if unwanted)"$'\n'
        fi
        ;;
    esac
done

# Earlier versions disabled this one, which system/motd.ts keeps.
script='/etc/update-motd.d/98-reboot-required'
[[ ! -e "${script}" || -x "${script}" ]] || out+="not executable: ${script}; run scripts/cleanup.ts"$'\n'

state="$(systemctl is-enabled motd-news.timer 2>/dev/null)" || true
[[ "${state}" != enabled ]] || out+='motd-news.timer is enabled'$'\n'
report 'MOTD shows only the cat and the pending update, fsck or reboot notices' "${out}"

# Vim
out=''
# dpkg exits non-zero when anything differs, which includes the documentation minimized images leave out.
verify="$(dpkg --verify vim-common 2>/dev/null)" || true
[[ "${verify}" != *' /etc/vim/vimrc'* ]] || out='/etc/vim/vimrc differs from the package version; run scripts/cleanup.ts'
report 'package vimrc untouched' "${out}"

# Commands
out=''
for name in 7zz 7zzs shfmt ldu git-deep-gc; do
    [[ -x "/usr/local/bin/${name}" ]] || out+="missing: /usr/local/bin/${name}"$'\n'
done
report 'commands installed' "${out}"
