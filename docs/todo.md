# TODO

## 從 olds/ 改寫

- [ ] 依序改寫為 TypeScript（`scripts/`，以 `scripts/kit/run.sh` 執行），改完刪除 `olds/` 對應檔：`bootstrap/ubuntu/files/scripts/create-user.sh`（改寫為 `scripts/system/add-user.ts`）優先，其次 `toolkit/install/install-rust-recommend-tools.sh`、`others/`；`libs/` 在沒有剩餘腳本引用後刪。只留仍在使用的；設定檔（`olds/toolkit/conf/`）照安裝路徑放根目錄 `conf/`（`conf/etc/x` → `/etc/x`），以 `scripts/libs/conf.ts` 的 `installConf` 安裝；會被腳本加工的範本、簽章金鑰放使用它的腳本旁。
- [ ] 跑過舊版的主機都執行過 `scripts/cleanup.ts` 後：刪除 `scripts/cleanup/` 下的對應項目。項目都刪完就連同 `scripts/cleanup.ts`、`scripts/libs/cleanup.ts` 與 `eslint.config.mjs` 的 `scripts/cleanup/**` 一起刪，遷移檢查用的 `scripts/check-cleanup.sh` 也刪，並刪 `.editorconfig` 中只對應 `scripts/cleanup/shell-files/` 的 `*.bash`、`*.bashrc`、`*.profile`、`profile`。刪 `scripts/cleanup/sshd-config.ts` 時，`scripts/security/ssh.ts` 驗證 port 的去重（`new Set`）一起拿掉。
- [ ] 所有舊主機都遷移完（Docker 位址池、新版 ufw-docker 清單）後：刪 `scripts/install/docker.ts` 為舊引擎保留的 `supportsNetworkDefaults` 分支與警告，以及「既有網路要重建」的兩則註解。`scripts/install/ufw-docker.ts` 的網段涵蓋檢查不是遷移用的，保留。
- [ ] `olds/` 清空後：刪 `eslint.config.mjs` 與 `tsconfig.json` 中排除 `olds` 的 TODO 設定，以及 `package.json` lint scripts 的 `--exclude olds`。
- [ ] `bunfig.toml` 的 `minimumReleaseAgeExcludes` 中 `@kikiutils/eslint-config` 標有 `TODO: remove it`：不再需要即時取用新版時刪除。
- [ ] `@kikiutils/shared` 的 `Path` 加入 `mkdtemp` 後，`scripts/install/{7zip,acme}.ts` 改用，移除 `node:fs/promises` 的 `mkdtemp` 匯入。
- [ ] 抽共用：`scripts/libs/github-release.ts` 在第二個 repo 需要時搬到 scripts-kit；`scripts/libs/fs.ts` 的暫存檔再 rename 寫法有其他專案需要時，提案到 `@kikiutils/shared` 的 `Path`。
- [ ] VM 實測（LXD VM，`lxc restore <vm> clean` 還原）：改用 commander、ipaddr.js 與 Docker 位址池（`default-address-pools`）之後，`install/*`、`bin/` 與 `base-packages.ts` 尚未重測；重測範圍為 Debian 12、13 與 Ubuntu 24.04、26.04、26.10，含重跑與 `--reinstall`。另待測：`issue/acme-cert/index.ts` 實際簽發（需 Cloudflare 測試網域與 Let's Encrypt staging）、`service/mail-relay.ts` 各子命令。
- [ ] Let's Encrypt 的 ML-DSA Merkle Tree Certificates 開放（目標 2027 年 2 月初）且 acme.sh 支援後：`scripts/issue/acme-cert/index.ts` 加入 profile 選項，並確認 nginx／OpenSSL 能使用。傳統憑證維持 `ec-384`（Let's Encrypt 2026-12-03 的建議）。
- [ ] `scripts/issue/acme-cert/index.ts` 每次都從 `scripts/issue/acme-cert/ssl.conf` 重新產生 `/etc/nginx/public/ssls/<domain>.conf`，管理者的手動修改會被覆蓋；該檔很少手動改，有需要時再決定是否只在不存在時產生。
- [ ] nginx 既有主機的 cleanup（尚未寫，`scripts/install/nginx.ts` 在這些主機上跑之前要先有）：預設 server 已從 `domains/default.conf` 搬到 `conf.d/default-servers.conf`；既有主機的舊檔要由 `scripts/cleanup/` 項目移除，否則兩份 `default_server` 會讓 nginx 啟動失敗。同一項目順手移除已無用的 `/etc/nginx/public/ssls/example.conf`（範本已搬到 `scripts/issue/acme-cert/ssl.conf`）。
- [ ] nginx 既有主機的 cleanup（同上）：`public/proxies/websocket.conf` 已併入 `default.conf` 與 `default-no-host.conf`。既有主機要由 `scripts/cleanup/` 項目先刪掉各 site 檔（`/etc/nginx/domains/` 下）的 `include public/proxies/websocket.conf;` 再移除舊檔：只同步新檔而不刪 include 會讓 `Upgrade`／`Connection` 送兩次，只刪舊檔則 `nginx -t` 失敗。
- [ ] nginx 既有主機的 cleanup（同上）：舊版的 AppArmor profile（`/etc/apparmor.d/usr.sbin.nginx`，新版不做 AppArmor，留著會繼續套在新 binary 上）、GeoIP2 模組檔（`/usr/lib/nginx/modules/`）與 `libmaxminddb0`、`/etc/nginx.bak*`、`/usr/lib/nginx/build-info`、`/usr/local/sbin/update-cloudflare-nginx`（新檔名有 `.sh`）、舊版 Fail2Ban 產生的 `/etc/fail2ban/jail.d/10-linux-configs-services.local`（刪掉後 `scripts/check-cleanup.sh` 結尾對它的 INFO 一併移除）。舊腳本在 git 歷史的 `olds/toolkit/`。
- [ ] nginx：arm64 未支援（建置旗標只在 x86-64 驗證過）；有機器可驗證時再加。
- [ ] nginx：systemd unit 的沙箱選項（`ProtectSystem` 等）未加，需逐項實測。
- [ ] nginx：Ubuntu 26.10 借用 26.04（`resolute`）的 apt.llvm.org 來源；apt.llvm.org 有 `stonking` 後移除 `scripts/install/nginx.ts` 的 `llvmCodename` 對照。
- [ ] nginx：OpenSSL 已編入 kTLS 支援但未啟用；實測 `ssl_conf_command Options KTLS;`（需主機載入 `tls` 核心模組）對靜態檔傳輸的效益後決定是否加進 `nginx.conf`。
- [ ] `bin/` 下有邏輯的指令（`git-deep-gc.sh`）目前維持 Bash：TS 版需編譯成單一執行檔才能單獨安裝，而 `bun build --compile` 每個約 60–100MB，Perry（v0.5）與 scriptc（實驗性）尚未說明 `child_process` 支援。等其中一個成熟或 Bun 執行檔明顯變小再評估。

## 建置速度、編譯快取與旗標整理

來源：2026-12-05 在 OvenMediaEngine（`/data/undefined/gitlab/infrastructure/oven-media-engine`）的實測結論，批次寫入，尚未確認本 repo 的實際設定；逐項先實測再改，不適用就刪項。前提：不降低 runtime 效能與安全性，產物略大可接受。

本 repo 相關位置：

- `scripts/libs/nginx/build.ts`（nginx 與所有相依：LLVM 23、ccache、ThinLTO；C/C++ 項目已套用）
- `olds/toolkit/install/install-rust-recommend-tools.sh` 安裝 kache；`kache init` 裝的全域 `cc`／`clang` shim 影響本機所有 C 建置，決定是否保留 C shim

- [ ] 實測基準：冷、熱建置各跑一次，記錄各步驟時間與快取命中率（kache 用 `kache explain`，ccache 用 `ccache -z` 後 `ccache -s`，Docker 用 `--progress=plain` 看每步 `DONE` 秒數）；只看設定不算數。
- [ ] C/C++ 編譯快取：kache 2.5 遇到未分類旗標整條 passthrough（不快取、不報錯），已確認 `-flto=thin`、`-fno-plt`、`-mtune=*`、`-mno-mwaitx`、`-mno-rdpru`；`kache explain` 最後的 Not cached 區塊會列出 `unsupported: cc unsupported flag(s)`。本機 PATH 有 kache 的 `cc`／`gcc`／`clang` shim（`~/.local/lib/kache/shims`），以這些名稱呼叫的 C 建置都會經過它。命中率低就改 ccache（以完整參數算 key，不挑旗標）：CMake 用 `CMAKE_<LANG>_COMPILER_LAUNCHER=ccache`，autotools／make 用 `CC="ccache /usr/bin/clang"`，編譯器寫絕對路徑以免再經過 kache shim。OME 實測 Release 重建 86s→10.9s，ccache 冷建置多約 8%。
- [ ] C/C++ Release 旗標（clang + lld；GCC 對照調整）：
  - 可移除（產物不變）：`-fomit-frame-pointer`（x86-64 `-O1` 以上預設）、`-Wl,-O1`（lld 預設）、全為 LTO 物件時的 `-ffunction-sections -fdata-sections`（lld 做 LTO 時自動每函式一個 section；非 LTO 物件仍需要）。
  - 可加：`-Wl,-z,pack-relative-relocs`（目標機 glibc ≥ 2.36，Ubuntu 22.04 是 2.35 不可用；OME relocation 476KB→約 80KB）；Release 的 `-Wl,--icf=safe`（OME `.text` -4%，連結時間不變；`--icf=all` 會讓不同函式的指標相等）；ThinLTO 的 `-Wl,--thinlto-cache-dir=<dir>`（OME 熱 cache 連結 10.4s→0.5s）。
  - 最後會 strip 的建置，`-g` 只增加編譯與連結時間（OME 連結 10.4s→6.6s）；要行號可用 `-gline-tables-only`。
  - `--export-dynamic`／`-rdynamic` 讓 LTO 無法 internalize（OME 移除後 `.text` -14%），但 `backtrace_symbols` 會失去函式名；需要 crash backtrace 就保留。
  - 保留：`-O2`／`-O3`、ThinLTO、`-fno-plt`（搭配 `-z now`）、`-fno-semantic-interposition`、`-fstack-protector-strong`、`_FORTIFY_SOURCE=3`、full RELRO；`-fstack-clash-protection`、`-fcf-protection` 是安全強化，不為速度拿掉。
- [ ] Rust 編譯快取：kache 對 rustc 正常，保留。`cc` crate 編的 C 依賴（ring、aws-lc-sys、zstd-sys 等）經本機 kache shim，用 `kache explain` 看是否 passthrough；`cargo zigbuild` 走 `zig cc`，不經 kache。
- [ ] Rust release 旗標：mold／lld 都支援 `-C link-arg=-Wl,--icf=safe`（範本註解中的 `--icf=all` 會讓不同函式的指標相等）；`-C link-arg=-Wl,-z,pack-relative-relocs` 只在目標機 glibc ≥ 2.36 時加（Ubuntu 22.04 不行）；`force-frame-pointers=yes` 約 1–2% runtime 成本換 profiling，依需求決定；`lto = "fat"` + `codegen-units = 1` 建置最慢但 runtime 最好，不為建置速度改。
