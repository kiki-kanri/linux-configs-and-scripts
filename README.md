# linux-configs-and-scripts

Debian 12/13、Proxmox VE 8/9、Ubuntu 24.04/26.04/26.10 主機的設定檔與設定腳本。

## 設定主機

新主機或已設定過的主機皆可執行：

```bash
sudo bash -c "$(
    cat <<'BOOTSTRAP'
set -euo pipefail

apt-get update
apt-get install -y ca-certificates curl
script="$(curl -fsSL "https://raw.githubusercontent.com/kiki-kanri/linux-configs-and-scripts/main/bootstrap.sh?t=$(date +%s%N)")"
bash -c "${script}"
BOOTSTRAP
)"
```

- 不用 `| bash`：標準輸入要留給終端回答問題，sudo-rs 對管線進來的 shell 也有問題。
- 沒有 sudo 的主機以 root 從 `bash -c` 開始執行。
- 無訂閱的 Proxmox VE 先把 APT 換成 no-subscription 套件庫，否則 `apt-get update` 會失敗。
- 會詢問時區、主機名稱與 sshd 設定，其餘自動執行；完成後重開機。
- UFW 只放行 sshd 的 port，不會啟用。

## 單獨執行

repo 位於 `/scripts/linux-configs-and-scripts`，僅 root 可讀；每個步驟都是 `scripts/` 下可單獨重跑的腳本：

```bash
cd /scripts/linux-configs-and-scripts
scripts/kit/run.sh scripts/security/ssh.ts --help
```
