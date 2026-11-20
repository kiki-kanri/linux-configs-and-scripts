#!/usr/bin/env bash

# shellcheck shell=bash
# shellcheck disable=SC1091

set -euo pipefail

SCRIPT_DIR="$(cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
readonly SCRIPT_DIR
source "${SCRIPT_DIR}/../../libs/common.sh"

# Constants/Variables
readonly CONF_DIR="${REPO_ROOT}/toolkit/conf"
readonly POSTFIX_DIR='/etc/postfix'

# Run
main() {
    local mail_hostname="${1:-}"
    local list
    local ID VERSION_ID PRETTY_NAME

    if (($# > 1)); then
        log_error 'Usage: install-postfix.sh [mail-hostname]'
        exit 2
    fi

    # Reinstalls keep the hostname from the installed base configuration.
    if [[ -z "${mail_hostname}" && -f "${POSTFIX_DIR}/main.base.cf" ]]; then
        mail_hostname="$(sed -n 's/^myhostname = //p' "${POSTFIX_DIR}/main.base.cf")"
    fi

    if [[ ! "${mail_hostname}" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$ ]]; then
        log_error 'Usage: install-postfix.sh [mail-hostname]; the hostname is required on first install'
        exit 2
    fi

    require_root
    source /etc/os-release
    case "${ID}:${VERSION_ID}" in
    debian:12 | debian:13 | ubuntu:24.04 | ubuntu:26.04 | ubuntu:26.10) ;;
    *)
        log_error "Unsupported operating system release: ${PRETTY_NAME}"
        exit 1
        ;;
    esac

    log_info 'Installing Postfix and OpenDKIM...'
    debconf-set-selections <<<'postfix postfix/main_mailer_type select No configuration'
    apt-get update
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends opendkim opendkim-tools postfix

    log_info 'Installing Postfix relay configuration...'
    sed "s/^myhostname = .*/myhostname = ${mail_hostname}/" "${CONF_DIR}/postfix/main.base.cf" >"${POSTFIX_DIR}/main.base.cf"
    chmod 644 "${POSTFIX_DIR}/main.base.cf"
    install -o root -g root -m 644 "${CONF_DIR}/postfix/smtp_header_checks" "${POSTFIX_DIR}/smtp_header_checks"
    install -o root -g root -m 755 "${REPO_ROOT}/toolkit/service/reconfigure-postfix.sh" "${POSTFIX_DIR}/reconfigure.sh"
    install -o root -g root -m 755 "${REPO_ROOT}/toolkit/service/postfix-add-domain.sh" "${POSTFIX_DIR}/add-domain.sh"
    for list in allowed_networks allowed_sender_domains; do
        if [[ -e "${POSTFIX_DIR}/${list}" ]]; then
            log_info "Keeping existing list: ${POSTFIX_DIR}/${list}"
        else
            install -o root -g root -m 644 "${CONF_DIR}/postfix/${list}" "${POSTFIX_DIR}/${list}"
        fi
    done

    install -d -o root -g root -m 755 /etc/opendkim
    install -o root -g root -m 644 "${CONF_DIR}/opendkim/opendkim.conf" /etc/opendkim.conf
    install -D -o root -g root -m 644 \
        "${CONF_DIR}/systemd/opendkim.service.d/zz-postfix-relay.conf" \
        /etc/systemd/system/opendkim.service.d/zz-postfix-relay.conf

    # The package starts OpenDKIM with its default socket; reconfigure.sh
    # starts it again with the relay configuration when signing is needed.
    systemctl daemon-reload
    systemctl stop opendkim
    systemctl enable --quiet postfix
    "${POSTFIX_DIR}/reconfigure.sh"
    # inet_interfaces changes require a restart rather than a reload.
    systemctl restart postfix

    log_success "Postfix send-only relay installed: ${mail_hostname}"
    log_info "Add sender domains with ${POSTFIX_DIR}/add-domain.sh; after editing ${POSTFIX_DIR}/allowed_networks, run ${POSTFIX_DIR}/reconfigure.sh"
}

main "$@"
