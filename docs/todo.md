# TODO

- [ ] Let's Encrypt 的 ML-DSA Merkle Tree Certificates 開放（目標 2027 年 2 月初）且 acme.sh 支援後：`scripts/issue/acme-cert/index.ts` 加入 profile 選項，並確認 nginx／OpenSSL 能使用。傳統憑證維持 `ec-384`（Let's Encrypt 2026-12-03 的建議）。
- [ ] nginx：Ubuntu 26.10 借用 26.04（`resolute`）的 apt.llvm.org 來源；apt.llvm.org 有 `stonking` 後移除 kit `src/linux/llvm.ts` 的 26.10 → `resolute` 對照（在 scripts-kit 改，再更新 kit）。
- [ ] 舊 nginx 主機都跑過 `scripts/migrate/nginx.ts` 後：刪除該檔與 `scripts/migrate/`。
- [ ] mail-relay：寄件網域原本由萬用 A、CNAME 或 MX 解析的名稱，在 `scripts/libs/mail-relay/dns.ts` 發佈 TXT 記錄後改指向 relay；寄件網域也架站或收信時，改為複製萬用記錄。
- [ ] kit `selectPurgeable` 不選會換裝替代套件的項目（`scripts/kit/src/linux/apt.ts`）：移回 scripts-kit 再更新 kit。
