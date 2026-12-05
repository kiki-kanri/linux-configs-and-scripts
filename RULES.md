# scripts 規範

適用於導入 kit 的 repo 的 `scripts/`。頂層的簡單腳本（docker entrypoint、`modify-files-permissions.sh` 等）不強制。

## 語言分工

- 有邏輯的腳本用 TypeScript，以 `scripts/kit/run.sh scripts/<name>.ts` 執行。
- Bash 只用於：Bun 可用前的前置作業、放到 `/etc` 等系統位置的檔案、薄的外部指令串接。出現分支、迴圈、解析或錯誤處理就改用 TS。

## 平台

- Windows 10 19045+、Ubuntu 24.04+、Debian 12+（PVE 8+）、macOS。不支援 Alpine 等其他系統。
- macOS 執行 Bash 腳本需要 Homebrew 的 Bash（≥ 4.4）。`kit/run.sh` 是 POSIX sh，不需要。

## Bash 開頭

```bash
#!/usr/bin/env bash

set -euo pipefail
shopt -s inherit_errexit

SCRIPT_DIR="$(cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "${SCRIPT_DIR}"
```

接收使用者路徑參數的腳本不 `cd`，改用 `"${SCRIPT_DIR}/..."` 組路徑。

## TypeScript

- 入口檔放 `scripts/<name>.ts`，頂層直接執行；共用程式碼放 `scripts/libs/`，只放定義，不被當成入口執行。
- 可重跑：重複執行結果不變；破壞性操作前先確認狀態。
- 輸出用 `@kikiutils/scripts-kit/logger` 的 `logger`。
- 失敗時 `throw new Error`，訊息寫出原因與下一步。
- lint：在 `eslint.config.mjs` 加入 `@kikiutils/scripts-kit/eslint` 的 `createScriptsConfigs(腳本 glob, lib glob)`，lib 只能放宣告與 export；`package.json` 的 `lint` 串接 `lint:shell`（`shellcheck` 與 `shfmt -d` 檢查未被 ignore 的 `*.sh`，寫法照 kit repo 的 `package.json`）。

## 安全

- secret 不放命令列參數、不輸出到 log。
- 下載後驗證 SHA-256：固定版本在程式內寫死 hash；安裝最新版時先解析出具體版本，再驗該版本由上游提供的 checksum。
- 系統檔先寫暫存檔再 rename，明確指定權限。
- 腳本內不自行提權；需要 root 時直接報錯並說明。例外：`kit/run.sh` 以 `sudo apt-get` 安裝缺少的 curl、unzip。
