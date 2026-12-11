#!/usr/bin/env bash

# Installed alone to /usr/local/sbin by scripts/security/blocklist.ts, so it cannot use anything from the repository.
# Loads the inet blocklist table: connections this host or its containers open to Spamhaus DROP and Emerging Threats compromised hosts are refused, and outbound SMTP is left to the postfix user only. Inbound traffic and the replies to it are never filtered, so a listed address that connects in still gets its answers. nft-blocklist-update.timer runs it daily to download the lists; nft-blocklist.service runs it with --no-download at boot. A list that fails to download or validate keeps its last good copy, so a failed run never opens what an earlier one blocked.

set -euo pipefail
shopt -s inherit_errexit

# Constants/Variables
readonly ALLOW_FILE='/etc/nft-blocklist/allow.list'
readonly STATE_DIR='/var/lib/nft-blocklist'
readonly IPV4_PATTERN='([0-9]{1,3}\.){3}[0-9]{1,3}'
readonly IPV4_CIDR_PATTERN="^${IPV4_PATTERN}(/[0-9]{1,2})?$"
readonly IPV6_CIDR_PATTERN='^[0-9a-fA-F:]*:[0-9a-fA-F:.]*(/[0-9]{1,3})?$'

failed=false

# Functions
fetch() {
    curl -fsSL --proto '=https' --connect-timeout 10 --max-time 120 --retry 3 "$1"
}

# Replaces the stored list with $2 unless it is empty, under half the stored size (a truncated download or an error page that happens to parse) or rejected by nft, which the boot load would then fail on. $3 and $4 are the set's type and flags.
store() {
    local name="$1" new="$2" stored="${STATE_DIR}/$1.list"
    local -i new_count stored_count=0

    new_count="$(wc -l <"${new}")"
    [[ ! -e "${stored}" ]] || stored_count="$(wc -l <"${stored}")"
    if ((new_count == 0 || new_count * 2 < stored_count)); then
        echo "${name}: ${new_count} entries against ${stored_count} before; the previous list is kept." >&2
        return 1
    fi

    {
        echo 'table inet blocklist_check {'
        print_set candidate "$3" "$4" "${new}"
        echo '}'
    } >"${tmp_dir}/check.nft"
    if ! nft -c -f "${tmp_dir}/check.nft"; then
        echo "${name}: nft rejects the list; the previous list is kept." >&2
        return 1
    fi

    # Chained: errexit does not apply in a function called with ||, and a partial copy must not replace the list.
    install -m 644 "${new}" "${stored}.new" && mv -f -- "${stored}.new" "${stored}"
}

# One JSON object per line, the last one a metadata record with the count of the others.
download_spamhaus() {
    local version="$1" list="${tmp_dir}/spamhaus-$1" pattern type expected

    [[ "${version}" == v4 ]] && pattern="${IPV4_CIDR_PATTERN}" type=ipv4_addr || pattern="${IPV6_CIDR_PATTERN}" type=ipv6_addr
    fetch "https://www.spamhaus.org/drop/drop_${version}.json" >"${list}.json" || return 1
    # Not an integer variable: bash would evaluate the downloaded text as an arithmetic expression.
    expected="$(jq -r 'select(.type == "metadata") | .records' "${list}.json")"
    jq -r 'select(.cidr) | .cidr' "${list}.json" >"${list}"
    if [[ ! "${expected}" =~ ^[0-9]+$ ]] || (($(wc -l <"${list}") != 10#${expected})) || grep -qvE "${pattern}" "${list}"; then
        echo "spamhaus-${version}: the list does not match its metadata." >&2
        return 1
    fi

    store "spamhaus-${version}" "${list}" "${type}" interval
}

# One IPv4 address per line; comments and blank lines aside, anything else means the response is not the list.
download_et_compromised() {
    local list="${tmp_dir}/et-compromised"

    fetch 'https://rules.emergingthreats.net/blockrules/compromised-ips.txt' | sed -e 's/#.*//' -e 's/[[:space:]]//g' -e '/^$/d' >"${list}" || return 1
    if grep -qvE "^${IPV4_PATTERN}$" "${list}"; then
        echo 'et-compromised: the response is not a list of IPv4 addresses.' >&2
        return 1
    fi

    store et-compromised "${list}" ipv4_addr ''
}

# Prints an nft set with the elements in file $4, which may be missing or empty.
print_set() {
    echo "    set $1 {"
    echo "        type $2;"
    # auto-merge: overlapping ranges in a list would otherwise fail the whole load.
    [[ -z "$3" ]] || printf '        flags %s;\n        auto-merge;\n' "$3"
    if [[ -s "$4" ]]; then
        echo '        elements = {'
        sort -u "$4" | sed -e 's/^/            /' -e '$!s/$/,/'
        echo '        }'
    fi

    echo '    }'
}

# Run
# Not under /tmp: at boot this runs alongside systemd-tmpfiles-setup.service, which empties a disk-backed /tmp (Debian 12).
tmp_dir="$(mktemp -d -p /run)"
trap 'rm -rf -- "${tmp_dir}"' EXIT
install -d -m 755 "${STATE_DIR}"

if [[ "${1:-}" != --no-download ]]; then
    download_spamhaus v4 || failed=true
    download_spamhaus v6 || failed=true
    download_et_compromised || failed=true
fi

# Outbound SMTP is how a compromised host sends spam; only Postfix, where this host relays mail, may connect out.
smtp_owner=''
if postfix_uid="$(id -u postfix 2>/dev/null)"; then
    smtp_owner="meta skuid != ${postfix_uid} "
fi

{
    # Created first so that the delete succeeds on the first load; the whole file is one transaction.
    echo 'table inet blocklist'
    echo 'delete table inet blocklist'
    echo 'table inet blocklist {'
    print_set allow_v4 ipv4_addr interval /dev/null
    print_set allow_v6 ipv6_addr interval /dev/null
    print_set drop_v4 ipv4_addr interval "${STATE_DIR}/spamhaus-v4.list"
    print_set drop_v6 ipv6_addr interval "${STATE_DIR}/spamhaus-v6.list"
    print_set compromised_v4 ipv4_addr '' "${STATE_DIR}/et-compromised.list"
    cat <<EOF
    set private_v4 {
        type ipv4_addr;
        flags interval;
        elements = { 10.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8, 169.254.0.0/16, 172.16.0.0/12, 192.168.0.0/16 }
    }

    set private_v6 {
        type ipv6_addr;
        flags interval;
        elements = { ::1/128, fc00::/7, fe80::/10 }
    }

    # Rejected rather than dropped, so the program connecting fails at once instead of waiting for a timeout.
    chain refuse_listed {
        ip daddr @drop_v4 ip daddr != @allow_v4 reject with icmpx admin-prohibited
        ip daddr @compromised_v4 ip daddr != @allow_v4 reject with icmpx admin-prohibited
        ip6 daddr @drop_v6 ip6 daddr != @allow_v6 reject with icmpx admin-prohibited
    }

    # Only traffic from container bridges: forwarded traffic to routed guests is inbound and stays unfiltered. Forwarded packets have no socket, so containers get no SMTP exception.
    chain container_out {
        jump refuse_listed
        tcp dport 25 ip daddr != @private_v4 reject with tcp reset
        tcp dport 25 ip6 daddr != @private_v6 reject with tcp reset
    }

    chain forward {
        type filter hook forward priority filter - 10; policy accept;
        ct state established,related return
        iifname "docker0" jump container_out
        iifname "docker_gwbridge" jump container_out
        iifname "br-*" jump container_out
    }

    chain output {
        type filter hook output priority filter - 10; policy accept;
        ct state established,related return
        jump refuse_listed
        tcp dport 25 ip daddr != @private_v4 ${smtp_owner}reject with tcp reset
        tcp dport 25 ip6 daddr != @private_v6 ${smtp_owner}reject with tcp reset
    }
}
EOF
} >"${tmp_dir}/blocklist.nft"

nft -f "${tmp_dir}/blocklist.nft"

# The administrator's exceptions, one address or CIDR range per line; connections to them are never refused. Added one by one after the table, so a line nft rejects only loses its own exception: in the same transaction it would fail the whole load, and after the flush ruleset of an nftables.service start or reload leave no table at all.
if [[ -r "${ALLOW_FILE}" ]]; then
    # The second test keeps a last line without a newline.
    while IFS= read -r entry || [[ -n "${entry}" ]]; do
        # nft resolves a host name in place of an address, reads a number with a leading zero as octal (010 is 8), and could read anything else as more than one element.
        set=''
        if [[ "${entry}" =~ ^(0|[1-9][0-9]{0,2})(\.(0|[1-9][0-9]{0,2})){3}(/(0|[1-9][0-9]?))?$ ]]; then
            set=allow_v4
        elif [[ "${entry}" =~ ^[0-9A-Fa-f.:]*:[0-9A-Fa-f.:]*(/(0|[1-9][0-9]{0,2}))?$ ]]; then
            set=allow_v6
        fi

        if [[ -n "${set}" ]] && nft add element inet blocklist "${set}" "{ ${entry} }"; then
            continue
        fi

        echo "${ALLOW_FILE}: ${entry} is ignored." >&2
        failed=true
    done < <(sed -e 's/#.*//' -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e '/^$/d' "${ALLOW_FILE}")
fi

[[ "${failed}" == false ]]
