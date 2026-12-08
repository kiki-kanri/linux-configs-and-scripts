# TODO

## 從 olds/ 改寫

- [ ] 依序改寫為 TypeScript（`scripts/`，以 `scripts/kit/run.sh` 執行），改完刪除 `olds/` 對應檔：`bootstrap/ubuntu/files/scripts/create-user.sh`（改寫為 `scripts/system/add-user.ts`）優先，其次 `others/`。只留仍在使用的；設定檔（`olds/toolkit/conf/`）照安裝路徑放根目錄 `conf/`（`conf/etc/x` → `/etc/x`），以 `scripts/libs/conf.ts` 的 `installConf` 安裝；會被腳本加工的範本、簽章金鑰放使用它的腳本旁。
- [ ] `olds/` 清空後：刪 `eslint.config.mjs` 與 `tsconfig.json` 中排除 `olds` 的 TODO 設定，以及 `package.json` lint scripts 的 `--exclude olds`。
- [ ] `@kikiutils/shared` 的 `Path` 加入 `mkdtemp` 後，`scripts/install/{7zip,acme}.ts` 改用，移除 `node:fs/promises` 的 `mkdtemp` 匯入。
- [ ] 抽共用：`scripts/libs/github-release.ts` 在第二個 repo 需要時搬到 scripts-kit；`scripts/libs/fs.ts` 的暫存檔再 rename 寫法有其他專案需要時，提案到 `@kikiutils/shared` 的 `Path`。
- [ ] Let's Encrypt 的 ML-DSA Merkle Tree Certificates 開放（目標 2027 年 2 月初）且 acme.sh 支援後：`scripts/issue/acme-cert/index.ts` 加入 profile 選項，並確認 nginx／OpenSSL 能使用。傳統憑證維持 `ec-384`（Let's Encrypt 2026-12-03 的建議）。
- [ ] nginx：systemd unit 的沙箱選項（`ProtectSystem` 等）未加，需逐項實測。
- [ ] nginx：Ubuntu 26.10 借用 26.04（`resolute`）的 apt.llvm.org 來源；apt.llvm.org 有 `stonking` 後移除 `scripts/install/nginx.ts` 的 `llvmCodename` 對照。
- [ ] nginx：OpenSSL 已編入 kTLS 支援但未啟用；實測 `ssl_conf_command Options KTLS;`（需主機載入 `tls` 核心模組）對靜態檔傳輸的效益後決定是否加進 `nginx.conf`。
