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
- 系統 log 只留 journal（Ubuntu 的 rsyslog 會移除，`/var/log/auth.log`、`syslog` 不再產生），以 `journalctl` 查看。
- 會載入每日更新的 IP 封鎖清單（nftables 表 `inet blocklist`），只拒絕主機與容器主動連往清單位址，外部連入及其回應不受影響；連往公網的 SMTP（port 25）只有 Postfix 能發出，不受 allow.list 影響；要放行某個目的地，把它加進 `/etc/nft-blocklist/allow.list`，再執行 `systemctl restart nft-blocklist.service`。

## 精簡雲端映像

剛開的雲端機器（AWS、GCP、騰訊雲、Vultr，其他平台只做共通部分）可在設定主機前執行一次，移除用不到的套件、廠商管理 agent（SSM、TAT、YunJing、OS Config）並清空所有 log；無法復原，會確認三次，先拍快照：

```bash
sudo git clone https://github.com/kiki-kanri/linux-configs-and-scripts /scripts/linux-configs-and-scripts
sudo /scripts/linux-configs-and-scripts/scripts/kit/run.sh /scripts/linux-configs-and-scripts/scripts/system/prune-cloud-image.ts
```

- 移除後主控台的遠端指令、Session Manager、重設密碼等功能不再可用，只能經 SSH 或序列主控台管理。
- cloud-init 保留但自下次開機停用，刪除 `/etc/cloud/cloud-init.disabled` 即可恢復。

## 單獨執行

repo 位於 `/scripts/linux-configs-and-scripts`，僅 root 可讀；每個步驟都是 `scripts/` 下可單獨重跑的腳本：

```bash
cd /scripts/linux-configs-and-scripts
scripts/kit/run.sh scripts/security/ssh.ts --help
```

## nginx：讓指定的站只接受 Cloudflare

`scripts/install/nginx.ts` 會裝好每日更新 Cloudflare 網段的 timer，產生 `/etc/nginx/conf.d/cloudflare-nginx.conf`：同一份網段同時用於還原訪客 IP 與判斷連線是否來自 Cloudflare。

不該被繞過 Cloudflare 直連的站，在它的 `server {}` 內、任何無條件 `return` 之前加：

```nginx
include public/access/cloudflare-only.conf;
```

- 非 Cloudflare 的連線回 444；沒加的站不受影響。
- 同一個站的每個 `server` 區塊都要加（含其他主機名稱與 listen），否則仍可從沒加的那個直連。
- 這是站台層級的 HTTP 存取控制，不是防火牆：TCP／TLS 連線仍會到達主機，其他 Cloudflare 客戶也能從受信任的 Cloudflare IP 送流量。需要更強的保證時用防火牆或 Authenticated Origin Pulls。
