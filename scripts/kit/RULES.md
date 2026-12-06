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
- 相依：`run.sh` 執行腳本檔時，`node_modules` 不存在或與 `bun.lock` 不一致就先以 `bun install --frozen-lockfile` 安裝，新 clone 或 pull 之後不必手動安裝。以 `sudo` 執行時安裝出來的檔案屬於 root。
- 可重跑：重複執行結果不變；破壞性操作前先確認狀態。
- 輸出用 `@kikiutils/scripts-kit/logger` 的 `logger`。
- 外部指令用 execa；綁定選項的實例以 `execa` 或 `run` 開頭命名（如 `run`、`execaParsed`），lint 依名稱辨識 template 寫法。
- HTTP 請求用 axios，不用 `fetch`；設 `validateStatus: null` 後自行檢查狀態碼。
- 腳本直接匯入的套件（execa、axios、`@kikiutils/shared` 等）列在 repo 自己的 `package.json`：isolated linker 下，kit 的 dependencies 只有 kit 內的檔案能匯入。
- 失敗時 `throw new Error`，訊息寫出原因與下一步。
- lint：在 `eslint.config.mjs` 加入 `@kikiutils/scripts-kit/eslint` 的 `createScriptsConfigs(腳本 glob, lib glob)`，lib 只能放宣告與 export；`package.json` 的 `lint` 在 eslint 之後接 `bun scripts/kit/bin/lint-shell.ts`（`lint:fix` 加 `--fix`），以 `shellcheck` 與 `shfmt` 檢查未被 ignore 的 `*.sh`，要略過的路徑用 `--exclude`。

### 入口檔

- CLI：每支入口檔（含沒有參數的）都以 `@commander-js/extra-typings` 的 `Command` 解析，`--help` 因此不會執行腳本，多餘的參數與未知選項會被拒絕。
- 檔頭只留一行 `// Usage:`，寫完整執行方式；用途與注意事項寫在 `.description()`，用第三人稱句子（`Installs…`、`Sets…`）。選項說明小寫開頭、不加句號。
- 頂層順序：imports → type／interface → 一般常數 → CLI 定義（常數區最後一項）→ function → 參數驗證 → 權限檢查（如 `assertRoot()`）→ 前置檢查 → 主流程 → `logger.success`。
- 選項：`const options = new Command()….parse().opts()`，以 `options.xxx` 取用，鏈式呼叫一行一個；沒有參數的寫 `new Command().description('…').parse();`。有子命令時在檔尾定義並 `await program.parseAsync()`，選項以參數傳入 function，不讀全域。
- 命名：模組層級的 `Path` 常數，檔案用 `…Path`、目錄用 `…Dir`。
- 路徑：多個檔案共用的放 `scripts/constants/paths/index.ts`，以 `import * as paths from '…/constants/paths'` 取用（`paths.<群組>.<名稱>`）；只有一個檔案用的留在該檔。
- 守衛句：只有一個 `throw` 的寫成一行；連續的守衛句之間不留空行。
- 訊息：進行中以 `...` 結尾；安裝完成用 `<名稱> installed: <版本或路徑>`；句子以句號結尾，以值或路徑結尾的不加。

## 安全

- secret 不放命令列參數、不輸出到 log。
- 下載後驗證 SHA-256：固定版本在程式內寫死 hash；安裝最新版時先解析出具體版本，再驗該版本由上游提供的 checksum。
- 系統檔先寫暫存檔再 rename，明確指定權限。
- 腳本內不自行提權；需要 root 時直接報錯並說明。例外：`kit/run.sh` 以 `sudo apt-get` 安裝缺少的 curl、unzip。
