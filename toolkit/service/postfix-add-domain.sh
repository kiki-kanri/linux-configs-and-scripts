#!/usr/bin/env bash

# shellcheck shell=bash

set -euo pipefail

# Constants/Variables
readonly POSTFIX_DIR='/etc/postfix'
readonly DOMAINS_FILE="${POSTFIX_DIR}/allowed_sender_domains"
# Must match DKIM_SELECTOR in reconfigure.sh.
readonly DKIM_SELECTOR='s1'

# Functions

# Installed as a standalone file under /etc/postfix; repo libraries are unavailable.
log_info() {
    printf '[postfix-relay] INFO: %s\n' "$*"
}

log_success() {
    printf '[postfix-relay] SUCCESS: %s\n' "$*"
}

log_error() {
    printf '[postfix-relay] ERROR: %s\n' "$*" >&2
}

print_dns_records() {
    local domain="$1"
    local ip="$2"
    local dkim_value

    dkim_value="$(tr -d '\n' <"/etc/opendkim/keys/${domain}/${DKIM_SELECTOR}.txt" | grep -o '"[^"]*"' | tr -d '" \t\n')"

    printf '\n'
    printf '%-5s %-40s %s\n' \
        TYPE NAME VALUE \
        A "${domain}" "${ip}" \
        TXT "${domain}" "v=spf1 ip4:${ip} -all" \
        TXT "${DKIM_SELECTOR}._domainkey.${domain}" "${dkim_value}" \
        TXT "_dmarc.${domain}" 'v=DMARC1; p=none'
    printf '\n'
    log_info 'Set the A record to DNS only on Cloudflare; change DMARC to p=reject after SPF, DKIM and DMARC pass'
}

# Run
main() {
    local domain ip default_ip

    if ((EUID != 0)); then
        log_error 'This script must be run as root'
        exit 1
    fi

    read -r -p 'Sender domain: ' domain
    domain="${domain,,}"
    if ((${#domain} > 253)) || [[ ! "${domain}" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$ ]]; then
        log_error "Invalid domain: ${domain}"
        exit 1
    fi

    # NAT may change the SMTP egress address, so it cannot be detected locally;
    # the relay hostname's A record is only offered as a default.
    default_ip="$(getent ahostsv4 "$(postconf -h myhostname)" | awk 'NR == 1 { print $1 }' || true)"
    read -r -p "Public sending IPv4${default_ip:+ [${default_ip}]}: " ip
    ip="${ip:-${default_ip}}"
    if [[ ! "${ip}" =~ ^((25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])\.){3}(25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])$ ]]; then
        log_error "Invalid IPv4 address: ${ip}"
        exit 1
    fi

    if sed 's/#.*//; s/[[:space:]]//g' "${DOMAINS_FILE}" | grep -qixF -- "${domain}"; then
        log_info "Domain is already allowed; skipping: ${domain}"
    else
        if [[ -n "$(tail -c 1 "${DOMAINS_FILE}")" ]]; then
            printf '\n' >>"${DOMAINS_FILE}"
        fi

        printf '%s\n' "${domain}" >>"${DOMAINS_FILE}"
        log_info "Added allowed sender domain: ${domain}"
    fi

    # Also runs for existing domains so a previously failed run gets its DKIM key.
    "${POSTFIX_DIR}/reconfigure.sh"

    print_dns_records "${domain}" "${ip}"
    log_success "Sender domain ready: ${domain}"
}

main "$@"
