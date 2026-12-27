# linux-configs-and-scripts

Debian 12/13、Proxmox VE 8/9、Ubuntu 24.04/26.04/26.10 主機的設定檔與設定腳本。

## 設定主機

新主機或已設定過的主機都可以執行，重跑會套用目前版本的設定：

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

- 無訂閱的 Proxmox VE 先把 APT 換成 no-subscription 套件庫，否則 `apt-get update` 會失敗。
- repo 會 clone 到 `/scripts/linux-configs-and-scripts`，僅 root 可讀；詢問時區、主機名稱（PVE 不問）、sshd 設定，並視主機情況詢問網路連線檢查與列印（桌面）、QEMU guest agent（虛擬機）、加密磁碟的 TRIM，最後詢問是否啟用 UFW（會放行 sshd 的 port；Proxmox VE 上不問）、安裝 Docker 與 ufw-docker（UFW 未啟用時只裝 Docker）、nginx、acme.sh，完成後自行重開機。
- 系統 log 只留 journal（`/var/log/auth.log`、`syslog` 不再產生），以 `journalctl` 查看。
- 主機與容器主動連往每日更新的 IP 封鎖清單（nftables 表 `inet blocklist`）的位址會被拒絕，外部連入不受影響；連往公網的 SMTP 只有 Postfix 能發出。要放行某個目的地，加進 `/etc/nft-blocklist/allow.list` 後執行 `systemctl restart nft-blocklist.service`。

## 精簡雲端映像

剛開的雲端機器（AWS、GCP、騰訊雲、Vultr；其他平台只做共通部分）可在設定主機前執行一次：移除用不到的套件與廠商管理 agent（SSM、TAT、YunJing、OS Config），清空 log 與快取。無法復原，會確認三次；若擔心出問題，先建立快照。

```bash
sudo apt-get update && sudo apt-get install -y ca-certificates git &&
    sudo git clone https://github.com/kiki-kanri/linux-configs-and-scripts /tmp/lcas &&
    sudo /tmp/lcas/scripts/kit/run.sh /tmp/lcas/scripts/system/prune-cloud-image.ts
```

- 依賴這些 agent 的主控台功能（遠端指令、Session Manager、重設密碼等）之後不能用，只能經 SSH 或序列主控台管理。
- cloud-init 保留但自下次開機停用，刪除 `/etc/cloud/cloud-init.disabled` 即可恢復。
- 安全更新改從發行版官方來源取得，其他套件仍用映像預設的 mirror。

## 單獨執行腳本

`scripts/` 下的腳本都能單獨執行，`--help` 列出選項。裝進系統的檔案與排程都不回讀 repo，所以 repo 可以 clone 到任何地方，用完即刪：

```bash
cd /scripts/linux-configs-and-scripts
scripts/kit/run.sh scripts/security/ssh.ts --help
```

★ 為設定主機時會執行的步驟。

| 腳本 | 用途 |
|---|---|
| `check/host.ts` | 只讀檢查：腳本是否跑過且為 repo 目前版本、`conf/` 與 `bin/` 裝的檔案是否與 repo 一致、UFW 對照 sshd／nginx／實際監聽的 port、Docker 對外發佈的 port、失敗的 unit、Fail2Ban、nginx、憑證效期、待裝的安全更新、時間同步、磁碟；有 FAIL 時結束碼為 1。各腳本成功跑完時把執行到的 repo 檔案雜湊記在 `/var/lib/linux-configs-and-scripts/applied.json`，與目前 repo 比對 |
| `install/base-packages.ts` ★ | 基本套件；關閉自動升級，套件清單仍每日更新，更新改為手動安裝 |
| `install/7zip.ts` ★、`install/shfmt.ts` ★、`install/bin.ts` ★ | 7-Zip、shfmt 最新版，`bin/*.sh` 裝到 `/usr/local/bin` |
| `install/acme.ts` | acme.sh；重跑會更新並保留既有憑證 |
| `install/docker.ts` | Docker Engine；之後建立的 bridge 網路發佈 port 預設只綁 loopback，要對外須明確指定位址 |
| `install/ufw-docker.ts` | ufw-docker，讓已啟用的 UFW 也能管 Docker 發佈的 port |
| `install/golang.ts`、`install/node.ts` | Go（重跑即更新）、NodeSource 的 Node.js；npm、pnpm 裝到 `/usr`，pnpm 由 timer 每日在 `node.ts` 寫死的大版本內更新 |
| `install/nginx.ts` | 從原始碼建置 nginx（HTTP/3、Brotli、zstd），附 Cloudflare 網段更新與 Fail2Ban jail；每次執行都重建並重啟，`nginx.conf` 回到 repo 版本，只保留各主機的部分調整值，舊檔留在 `nginx.conf.old` |
| `install/chewing.ts` | GNOME 的新酷音（注音）輸入法，加入已登入使用者的輸入來源；沒有 GNOME 的主機會直接報錯停止；預設以右 Shift 切換中英文，不蓋掉使用者自己的設定；Ubuntu 以中文安裝時附帶的其他輸入法（fcitx5 整套，ibus 的拼音、m17n 與倉頡、速成、五筆等字表）與簡體中文語言包，可選擇一併移除 |
| `install/vscode.ts` | 從 Microsoft 的 APT 套件庫安裝 VS Code，不加入 `copilot` 指令；之後隨 `apt upgrade` 更新 |
| `install/rust-tools.ts` | 以要使用的帳號執行，裝 Cargo 工具到該帳號 |
| `issue/acme-cert/index.ts` | 經 Cloudflare DNS 簽萬用憑證 |
| `security/ssh.ts` ★ | sshd 設定與 UFW 放行；開機時補產生缺少的 host key |
| `security/fail2ban.ts` ★ | sshd、recidive jail，有 nginx 時加 nginx jail |
| `security/kernel.ts` ★、`security/permissions.ts` ★ | kernel 安全基準，kernel 當機 10 秒後自動重開；新家目錄不開放他人、`su` 限 sudo 群組、關閉 core dump 並移除 `kdump-tools`（釋放它在開機時保留的記憶體） |
| `security/privacy.ts` ★ | 關閉遙測與回報；移除 rsyslog，journal 上限 1G |
| `security/blocklist.ts` ★ | 上述的 IP 封鎖清單 |
| `security/js-package-managers.ts` ★ | npm、pnpm、Bun 設定（發佈冷卻期、無遙測），寫入 `/etc/skel` 並覆蓋 root 與一般帳號的設定檔；設定主機時不詢問，既有 `.npmrc` 的私有 registry 與 token 也會被蓋掉 |
| `service/mail-relay.ts` | SMTP relay：在 port 25 收 `allowed_networks` 的信，以各寄件網域的 DKIM 簽章後直送收件方 MX |
| `system/shell.ts` ★、`system/locale.ts` ★、`system/motd.ts` ★、`system/vim.ts` ★ | shell 設定、系統語言 `en_US.UTF-8`（桌面保留原本的語言，只讓 SSH 到其他主機時用 `C.UTF-8`）、MOTD、Vim 設為預設編輯器 |
| `system/desktop.ts` ★ | 只對桌面作用：移除 `cups-browsed`、`hplip`、`hwctl`（Ubuntu 硬體認證檢查）、LibreOffice、Remmina、Rhythmbox、Shotwell、Thunderbird、Transmission，以及內建的備份、行事曆、相機、字元、時鐘、字型檢視、記錄檢視、掃描、Sysprof、開機碟製作與影片播放，並以政策檔關閉 Firefox 與 VS Code 的遙測（保留檔案中的其他政策）；詢問是否保留網路連線檢查（會定期連往發行版的伺服器，公共 Wi-Fi 的登入頁靠它自動跳出），以及是否使用列印與區網探索（不用則停用 CUPS 與 Avahi，不移除；`.local` 名稱也不再能解析）；重跑時後來自行裝回的也會再移除 |
| `system/virtual-machine.ts` ★ | 只對虛擬機作用（桌面與伺服器皆然，不限虛擬化平台）：移除只對實體硬體有用的 `fwupd`、韌體更新 snap、`modemmanager`；宿主機開了 QEMU guest agent 通道（如 Proxmox VE、libvirt）時詢問是否安裝 `qemu-guest-agent`，宿主機可藉它正常關機、做一致的備份，也能在虛擬機內以 root 執行指令 |
| `system/encrypted-trim.ts` ★ | 有 LUKS2 加密磁碟且底層支援 TRIM 時，詢問是否讓 TRIM 通過加密層（需輸入磁碟密碼，下次開機生效），SSD 才知道哪些區塊已釋放、虛擬磁碟才能縮小；代價是能讀到磁碟的人看得出用量 |
| `system/add-user.ts`、`system/remove-user.ts` | 新增只能以金鑰登入的帳號；刪除帳號連同家目錄，並結束它的 session 與程序 |
| `system/swap.ts` | 把 `/swapfile`（512M–8G）設為唯一的 swap，或以 `--disable` 移除所有 swap；swap 在分割區或 LV 上時報錯不動 |
| `system/expand-disk-space.ts` | 磁碟加大後，依序擴大分割區、LVM 與檔案系統，可在掛載中進行；LVM 的 LV 會用掉 VG 全部剩餘空間 |
| `system/prune-cloud-image.ts` | 上述的精簡雲端映像 |
| `tuning/memory.ts` ★、`tuning/network.ts` ★ | 記憶體（透明大分頁、zswap、記憶體吃緊時保住 sshd）與網路調校，下次開機生效；透明大分頁設定不適用 MongoDB 7.0 以前的版本 |

## nginx：讓指定的站只接受 Cloudflare

`install/nginx.ts` 產生的 `/etc/nginx/conf.d/cloudflare-nginx.conf` 每日更新，同一份 Cloudflare 網段同時用於還原訪客 IP 與判斷連線來源。不該被繞過 Cloudflare 直連的站，在它的 `server {}` 內、任何無條件 `return` 之前加：

```nginx
include public/access/cloudflare-only.conf;
```

- 非 Cloudflare 的連線以 444 直接關閉，沒加的站不受影響。
- 同一個站的每個 `server` 區塊都要加（含其他主機名稱與 listen），否則仍可從沒加的那個直連。
- 這是站台層級的 HTTP 存取控制，不是防火牆：TCP／TLS 連線仍會到達主機，其他 Cloudflare 客戶也能從 Cloudflare 的 IP 送流量。需要更強的保證時用防火牆或 Authenticated Origin Pulls。

## nginx：前面還有一層代理

nginx 前面還有別的代理（例如另一台終結 TLS 的 nginx）時，在 `/etc/nginx/conf.d/trusted-proxies.conf` 加上那台的位址，所有站就會從 `X-Forwarded-For` 還原訪客 IP，之後 `systemctl reload nginx.service`：

```nginx
set_real_ip_from 10.0.0.5;
```

- 只列上一層代理本身，不要列整段內網，否則同網段的任何主機都能偽造訪客 IP。多層代理時每一層都只列自己的上一層。
- 這個檔案只在不存在時建立，重跑 `install/nginx.ts` 不會覆蓋。
