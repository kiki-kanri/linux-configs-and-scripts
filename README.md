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
- repo 會 clone 到 `/scripts/linux-configs-and-scripts`，僅 root 可讀。
- 執行中會詢問時區、主機名稱、sshd 與這台主機適用的設定，最後詢問是否啟用 UFW（會放行 sshd 的 port）、安裝 Docker、nginx、acme.sh；完成後自行重開機。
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
| `check/host.ts` | 只讀檢查腳本、設定檔、防火牆、服務、憑證與系統狀態；有 FAIL 時結束碼為 1 |
| `install/base-packages.ts` ★ | 基本套件；關閉自動升級，套件清單仍每日更新，更新改為手動安裝 |
| `install/7zip.ts` ★、`install/shfmt.ts` ★、`install/bin.ts` ★ | 7-Zip、shfmt 最新版，`bin/*.sh` 裝到 `/usr/local/bin` |
| `install/acme.ts` | acme.sh；重跑會更新並保留既有憑證 |
| `install/docker.ts` | Docker Engine；之後建立的 bridge 網路發佈 port 預設只綁 loopback，要對外須明確指定位址 |
| `install/ufw-docker.ts` | ufw-docker，讓已啟用的 UFW 也能管 Docker 發佈的 port |
| `install/golang.ts`、`install/node.ts` | Go（重跑即更新）、NodeSource 的 Node.js；npm、pnpm 裝到 `/usr`，pnpm 由 timer 每日在 `node.ts` 寫死的大版本內更新 |
| `install/nginx.ts` | 從原始碼建置 nginx（HTTP/3、Brotli、zstd）；每次執行都重建並重啟，`nginx.conf` 除各主機的調整值外回到 repo 版本，舊檔留在 `nginx.conf.old` |
| `install/chewing.ts` | GNOME 的新酷音（注音）輸入法，啟動時為英文模式，右 Shift 切換中英文；可一併移除 Ubuntu 中文安裝附帶的其他輸入法與簡體中文語言包 |
| `install/vscode.ts` | 從 Microsoft 的 APT 套件庫安裝 VS Code，不加入 `copilot` 指令；之後隨 `apt upgrade` 更新 |
| `install/chrome.ts` | 從 Google 的 APT 套件庫安裝 Google Chrome，供需要以 Google 帳號登入瀏覽器時使用；以政策檔關閉遙測、搜尋建議、線上拼字檢查、AI 功能、推廣內容、商品價格追蹤與預設瀏覽器提示（Chrome 會顯示由機構管理），之後隨 `apt upgrade` 更新 |
| `install/ghostty.ts` | Ghostty 終端機（Ubuntu 26.04 起），並設為預設終端機（桌面與「檔案」右鍵的「開啟終端機」、`Ctrl+Alt+T`）；在每個一般帳號的設定檔加入反白即複製、右鍵貼上，以及和 Windows Terminal 相同的 Ctrl+C／Ctrl+V 與配色，保留原有內容 |
| `install/celluloid.ts` | Celluloid 影片播放器（mpv 的 GNOME 介面），並設為各種影片的預設程式；能用 GPU 解碼時自動使用，否則用 CPU；不裝只有播放 YouTube 等網站才需要的 `yt-dlp` |
| `install/rust-tools.ts` | 以要使用的帳號執行，裝 Cargo 工具到該帳號 |
| `issue/acme-cert/index.ts` | 經 Cloudflare DNS 簽萬用憑證 |
| `security/ssh.ts` ★ | sshd 設定與 UFW 放行；開機時補產生缺少的 host key |
| `security/fail2ban.ts` ★ | sshd、recidive jail，有 nginx 時加 nginx jail |
| `security/kernel.ts` ★、`security/permissions.ts` ★ | kernel 安全基準，kernel 當機 10 秒後自動重開；新家目錄不開放他人、`su` 限 sudo 群組、關閉 core dump 並移除 `kdump-tools`（釋放它在開機時保留的記憶體） |
| `security/privacy.ts` ★ | 關閉遙測與回報；移除 rsyslog，journal 上限 1G |
| `security/blocklist.ts` ★ | 上述的 IP 封鎖清單 |
| `security/js-package-managers.ts` ★ | npm、pnpm、Bun 設定（發佈冷卻期、無遙測）；**直接覆蓋**所有帳號的設定檔，包括 `.npmrc` 裡的私有 registry 與 token |
| `service/mail-relay.ts` | SMTP relay：在 port 25 收 `allowed_networks` 的信，以各寄件網域的 DKIM 簽章後直送收件方 MX |
| `service/remote-desktop.ts` | 開啟 GNOME 47 以上（Debian 13、Ubuntu 26.04 起）的「遠端登入」（RDP），重開機後不必先在本機登入就能連；設定連線專用的帳密，並停用睡眠。防火牆需自行放行，預設 3389/tcp；Windows 的 `.rdp` 檔需有 `use redirection server name:i:1` |
| `service/wg-bypass-mullvad.ts` | 讓以 `wg-quick@` 服務或 NetworkManager 啟動的 WireGuard 介面不經過 Mullvad VPN App 的通道（Mullvad 封鎖網路時也照樣直接連出）；介面要先啟用，之後新增介面時重跑 |
| `system/shell.ts` ★、`system/locale.ts` ★、`system/motd.ts` ★、`system/vim.ts` ★ | shell 設定、系統語言 `en_US.UTF-8`（桌面保留原本的語言，只讓 SSH 到其他主機時用 `C.UTF-8`）、MOTD、Vim 設為預設編輯器 |
| `system/desktop.ts` ★ | 只對桌面作用：移除 LibreOffice、Thunderbird 等用不到的內建 App（清單見 `--help`，自行裝回的重跑時也會移除），以政策檔關閉 Firefox 的遙測、贊助內容與 Firefox Suggest，以及 VS Code 的遙測與意見回饋；GNOME 預設不記錄最近開過的檔案、程式使用頻率與螢幕使用時間，不建立檔案索引（只剩在「檔案」的資料夾內能搜尋檔名，總覽與全域搜尋找不到檔案），只用一個工作區，並可用 `Shift+Super+S` 截圖（各使用者可自行改回）；詢問是否保留網路連線檢查、列印與區網探索 |
| `system/virtual-machine.ts` ★ | 只對虛擬機作用：移除只對實體硬體有用的韌體更新（`fwupd` 與 Ubuntu 的 snap）；宿主機有開 QEMU guest agent（如 Proxmox VE、libvirt）時詢問是否安裝 |
| `system/encrypted-trim.ts` ★ | 只對 LUKS2 加密磁碟作用：詢問是否讓 TRIM 通過加密層，SSD 與虛擬磁碟才能回收已刪除的空間；需輸入磁碟密碼，下次開機生效 |
| `system/add-user.ts`、`system/remove-user.ts` | 新增只能以金鑰登入的帳號；刪除帳號連同家目錄，並結束它的 session 與程序 |
| `system/swap.ts` | 把 `/swapfile`（512M–8G）設為唯一的 swap，或以 `--disable` 移除所有 swap；swap 在分割區或 LV 上時報錯不動 |
| `system/expand-disk-space.ts` | 磁碟加大後，依序擴大分割區、LVM 與檔案系統，可在掛載中進行；LVM 的 LV 會用掉 VG 全部剩餘空間 |
| `system/prune-cloud-image.ts` | 上述的精簡雲端映像 |
| `tuning/memory.ts` ★、`tuning/network.ts` ★ | 記憶體（透明大分頁、zswap、記憶體吃緊時保住 sshd）與網路調校，下次開機生效；透明大分頁設定不適用 MongoDB 7.0 以前的版本 |

## 設定桌面

桌面在設定主機、重開機並登入桌面後，再依序執行其中需要的腳本（用途見上表）：

```bash
sudo -i
cd /scripts/linux-configs-and-scripts

# 桌面
scripts/kit/run.sh scripts/install/chewing.ts
scripts/kit/run.sh scripts/install/ghostty.ts
scripts/kit/run.sh scripts/install/celluloid.ts
scripts/kit/run.sh scripts/install/vscode.ts
scripts/kit/run.sh scripts/install/chrome.ts

# 遠端連線
scripts/kit/run.sh scripts/service/remote-desktop.ts
scripts/kit/run.sh scripts/service/wg-bypass-mullvad.ts

# 開發工具
scripts/kit/run.sh scripts/install/node.ts
scripts/kit/run.sh scripts/install/golang.ts
```

- `chewing.ts` 只會替執行當下已登入桌面的帳號加入輸入法，執行後登出再登入才生效。
- `remote-desktop.ts` 之後要放行 RDP，只開放給會用到的來源：`ufw allow from <來源 IP> to any port 3389 proto tcp`。
- `wg-bypass-mullvad.ts` 只有同時使用 Mullvad 與其他 WireGuard 時需要，執行前先依下節啟用該介面。
- `install/rust-tools.ts` 要以一般帳號執行，而上述目錄只有 root 可讀，需用該帳號另外 clone 一份。

### 匯入 WireGuard 設定

連線與介面名稱取自檔名，以下以 `wg10.conf` 為例：

```bash
sudo nmcli connection import type wireguard file wg10.conf
sudo nmcli connection up wg10
sudo wg show wg10
```

- 先連一次對端的內網位址，`wg show` 出現近期的 `latest handshake` 才算連上（沒有流量時不一定會交握）；沒有 `wg` 指令時安裝 `wireguard-tools`。
- 之後開機自動連線，不必先登入；確認能連後刪除 `wg10.conf`，裡面有私鑰。
- 要換設定時，先 `sudo nmcli connection delete wg10` 再重新匯入；經由這條連線遠端操作時會因此斷線。有用 `wg-bypass-mullvad.ts` 的話，重新匯入並啟用後要重跑它，否則會被 Mullvad 擋下。
- 同一份設定不要同時用在兩台機器。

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
