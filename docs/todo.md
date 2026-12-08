# TODO

- [ ] Let's Encrypt 的 ML-DSA Merkle Tree Certificates 開放（目標 2027 年 2 月初）且 acme.sh 支援後：`scripts/issue/acme-cert/index.ts` 加入 profile 選項，並確認 nginx／OpenSSL 能使用。傳統憑證維持 `ec-384`（Let's Encrypt 2026-12-03 的建議）。
- [ ] nginx：systemd unit 的沙箱選項（`ProtectSystem` 等）未加，需逐項實測。
- [ ] nginx：Ubuntu 26.10 借用 26.04（`resolute`）的 apt.llvm.org 來源；apt.llvm.org 有 `stonking` 後移除 `scripts/install/nginx.ts` 的 `llvmCodename` 對照。
- [ ] nginx：OpenSSL 已編入 kTLS 支援但未啟用；實測 `ssl_conf_command Options KTLS;`（需主機載入 `tls` 核心模組）對靜態檔傳輸的效益後決定是否加進 `nginx.conf`。
