# TODO

## 從 olds/ 改寫

- [ ] 依序改寫為 TypeScript（`scripts/`，以 `scripts/kit/run.sh` 執行），改完刪除 `olds/` 對應檔：`bootstrap/ubuntu/setup/workflow.sh` 優先，其次 `toolkit/install/*`、`toolkit/{init,service,security,bin}`、`others/`、`old/`。只留仍在使用的；設定檔（`olds/toolkit/conf/`）照安裝路徑放根目錄 `conf/`（`conf/etc/x` → `/etc/x`），以 `scripts/libs/conf.ts` 的 `installConf` 安裝；會被腳本加工的範本、簽章金鑰放使用它的腳本旁。
- [ ] `scripts/install/base-packages.ts` 確保安裝並啟用 `unattended-upgrades`（只裝安全更新）：最小安裝與自建 VM 不一定預設啟用；kernel 更新要重開機才生效，重開機策略另定（預設不自動重開）。
- [ ] 新增 `scripts/install/go.ts`：官方 tarball 驗 SHA-256（先解析最新版本，再驗 go.dev 提供的 checksum）後解壓到 `/usr/local/go`，`go`、`gofmt` 以 symlink 放 `/usr/local/bin`（同 `7zip.ts`）。不用 `/etc/profile.d` 改 PATH：只有登入 shell 讀，cron、systemd、`ssh host cmd` 讀不到。toolchain 全系統一份即可，專案要求的新版由 `GOTOOLCHAIN` 自動下載到使用者模組快取；使用者工具以 `go env -w GOBIN=$HOME/.local/bin` 放進 `~/.profile` 已加入的 PATH。
- [ ] 新增 `scripts/install/bun.ts`：全系統一份，從 GitHub release 解析最新版、驗 `SHASUMS256.txt` 後放 `/usr/local/bin/bun`，`bunx` 為指向它的 symlink；x64 無 AVX2 時改用 `-baseline`（判斷同 `kit/run.sh`）。與 `kit/run.sh` 快取的固定版 Bun 無關（那份只給腳本用）。更新靠重跑，不用 `bun upgrade`（root 擁有的檔案）。使用者的 `bun install -g` 以 `~/.bunfig.toml` 的 `[install] globalBinDir = "~/.local/bin"` 放進 `~/.profile` 已加入的 PATH。
- [ ] 新增 `scripts/install/rust.ts`：rustup 本來就按使用者安裝，腳本以目標使用者身分執行、不需要 root。直接下載 `static.rust-lang.org/rustup/dist/<target>/rustup-init` 並驗同處的 `.sha256`，不 pipe `sh.rustup.rs`；PATH 交給 rustup 寫入的 `~/.cargo/env`。已安裝則 `rustup update`。`olds/toolkit/install/install-rust-recommend-tools.sh` 的工具清單改為選項或獨立腳本，評估改用 `cargo-binstall` 省去編譯。
- [ ] bootstrap 改寫時：`/etc/skel/.bashrc` 與 `/root/.bashrc` 加入載入 `~/.bashrc.d/*.sh` 的迴圈，作為使用者層級設定入口（Debian／Ubuntu 預設只載入 `~/.bash_aliases`）。時區在 bootstrap 內詢問（預設 `Asia/Taipei`）後直接 `timedatectl set-timezone`，不另做腳本。
- [ ] 跑過舊版的主機都執行過 `scripts/cleanup.ts` 後：刪除 `scripts/cleanup/` 下的對應項目。項目都刪完就連同 `scripts/cleanup.ts`、`scripts/libs/cleanup.ts` 與 `eslint.config.mjs` 的 `scripts/cleanup/**` 一起刪。
- [ ] `olds/` 清空後：刪 `eslint.config.mjs` 與 `tsconfig.json` 中排除 `olds` 的 TODO 設定。
- [ ] README：`olds/README.md` 的 bootstrap 一行指令與 nginx「只允許 Cloudflare」說明，隨對應腳本改寫時搬到根目錄 `README.md` 並更新路徑。
- [ ] `@kikiutils/shared` 的 `Path` 加入 `mkdtemp` 後，`scripts/install/{7zip,acme}.ts` 改用，移除 `node:fs/promises` 的 `mkdtemp` 匯入。
- [ ] 抽共用：`scripts/libs/github-release.ts` 在第二個 repo 需要時搬到 scripts-kit；`scripts/libs/fs.ts` 的暫存檔再 rename 寫法有其他專案需要時，提案到 `@kikiutils/shared` 的 `Path`。
- [ ] VM 實測（LXD VM，`lxc restore <vm> clean` 還原）：`install/*` 與 `bin/` 已在 Debian 12、Ubuntu 26.04 通過（含重跑與 `--reinstall`；Debian 12 另測 node 22→26、get.docker.com 改用 `docker.sources`），`base-packages.ts` 另在 Debian 13、Ubuntu 24.04、Ubuntu 26.10 通過。待測：`issue/acme-cert.ts` 實際簽發（需 Cloudflare 測試網域與 Let's Encrypt staging）。
- [ ] Let's Encrypt 的 ML-DSA Merkle Tree Certificates 開放（目標 2027 年 2 月初）且 acme.sh 支援後：`scripts/issue/acme-cert.ts` 加入 profile 選項，並確認 nginx／OpenSSL 能使用。傳統憑證維持 `ec-384`（Let's Encrypt 2026-12-03 的建議）。
- [ ] nginx 改寫時：TLS 金鑰交換加入 `X25519MLKEM768`（需 OpenSSL 3.5+），防止流量被截存後日後解密。
- [ ] `bin/` 下有邏輯的指令（`git-deep-gc.sh`）目前維持 Bash：TS 版需編譯成單一執行檔才能單獨安裝，而 `bun build --compile` 每個約 60–100MB，Perry（v0.5）與 scriptc（實驗性）尚未說明 `child_process` 支援。等其中一個成熟或 Bun 執行檔明顯變小再評估。

## 審查發現（待修）

- [ ] `scripts/install/ufw-docker.ts` 的 `trustedSubnets`：主機在 `192.168.x` 區網或 `172.16/12` 的 VPC（AWS 預設 VPC 是 `172.31.0.0/16`）時，同網段機器連到明確發佈的 port 不需要 UFW route 規則，移除 `10/8` 的顧慮同樣適用這兩段；容器網路若用 `10.x` 則不在 deny 範圍。先決定信任來源與容器目的網段要不要分開設定。
- [ ] `scripts/service/mail-relay.ts add-domain --new-key`：舊 selector 的 TXT 永遠留在 DNS，腳本不刪也不提示；因私鑰外洩而換 key 時舊簽章仍可驗證。換 key 後列出舊 selector，走 Cloudflare 時提議刪除。
- [ ] 設定寫入後、重啟前失敗再重跑，只做 reload／start 卻回報成功：`mail-relay.ts` 的 `applyRelay`（`postfix check` 失敗後重跑，Postfix 仍聽舊的介面／IPv6）、`install/docker.ts`（`daemon.json` 已寫入，Docker 沿用舊的預設綁定）、`install/ufw-docker.ts`（`after.rules` 已寫入，UFW 未重啟）。重跑時不能只靠檔案前後比對判斷要不要 restart。
- [ ] `scripts/issue/acme-cert.ts`：換 Cloudflare token 後重跑但憑證未到期（沒加 `--force`）時簽發被跳過，acme.sh 不會存新 token，之後 cron 續期用舊 token 失敗。
- [ ] `scripts/issue/acme-cert.ts`：每次都從 `example.conf` 重新產生 `/etc/nginx/public/ssls/<domain>.conf`，管理者的手動修改會被覆蓋。
- [ ] `scripts/install/acme.ts` 用 `homedir()`、`scripts/issue/acme-cert.ts` 寫死 `/root/.acme.sh`：以 `sudo -E` 或保留 `HOME` 執行 `acme.ts` 時，acme.sh 裝到使用者家目錄並寫進 root 的 crontab，`acme-cert.ts` 找不到。兩邊統一成 root 的家目錄。
- [ ] `scripts/service/mail-relay.ts check`：`gmail.com` 的 MX 查詢失敗時整個 `check` 以原始錯誤中止，應記為一項失敗。

## 建置速度、編譯快取與旗標整理

來源：2026-12-05 在 OvenMediaEngine（`/data/undefined/gitlab/infrastructure/oven-media-engine`）的實測結論，批次寫入，尚未確認本 repo 的實際設定；逐項先實測再改，不適用就刪項。前提：不降低 runtime 效能與安全性，產物略大可接受。

本 repo 相關位置：

- `olds/toolkit/install/nginx/flags.sh`、`run.sh`（nginx ThinLTO；OpenSSL 走非 LTO 的 `BASE_CFLAGS`，`-ffunction-sections -fdata-sections` 只對它有用）
- `olds/toolkit/install/build-nginx.d-for-armu2204/`（Ubuntu 22.04，glibc 2.35：不能加 `pack-relative-relocs`）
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
