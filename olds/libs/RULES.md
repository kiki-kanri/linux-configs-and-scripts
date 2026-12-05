## Shell script rules

適用所有引入共用 library 的 repo。`<libs>` 指共用 library 目錄：下游為 `scripts/libs/`，upstream 為 `libs/`。

### 範圍與依賴

- Bash ≥ 4.4；macOS 用 Homebrew bash。
- `<libs>/common.sh`、`<libs>/public/*`、checker 規則集為 upstream-only：下游禁改，修 upstream 後原樣同步。Repo 專屬 helper 放 `<libs>/` 下 `public/` 以外。
- 已有 helper 必用，不重寫；清單見 `<libs>/public/README.md`。
- Repo 自有腳本放 `scripts/`，依用途分子目錄（例：`build/release/`、`tools/`、`package/`）；只服務單一平台的腳本，該平台由路徑或檔名表明。封裝模板與 maintainer assets 放 `packaging/`。
- 路徑由 `SCRIPT_DIR`／`REPO_ROOT` 推導，不依賴 cwd。
- Repo-local cache、下載、工具集中於單一 root（`.build/`、`.cache/`、`.tool/` 擇一）；package manager 安裝的工具用其標準位置。PATH 初始化前，repo-local tool 以絕對路徑呼叫。交付產物放 `dist/`。

### 骨架

```bash
#!/usr/bin/env bash

set -euo pipefail
shopt -s inherit_errexit

SCRIPT_DIR="$(cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
readonly SCRIPT_DIR
source "${SCRIPT_DIR}/libs/common.sh"

# Constants/Variables
readonly EXAMPLE_VALUE='example'

# Functions
helper() {
    :
}

# Run
main() {
    helper
}

main "$@"
```

- `source` 路徑依腳本相對 `<libs>` 的位置調整。省略空 section。`source` 由 `.shellcheckrc` 解析，不加 `SC1091` 等 directive。
- 需 local trap 或環境隔離時用 `main() ( ... )`。Self-extracting payload 可接在 `main "$@"` 之後。
- Library 只定義函式、常數、必要狀態；不產生下載、安裝等副作用。重複載入 guard 與 bootstrap 變數放 section 外。
- POSIX `sh`（maintainer scripts 等）：用 `.`，header 依其契約；其餘規則照用。無法 source library 時才自訂最小 logging，並註明原因。
- 不加 `BASH_SOURCE` guard；無參數腳本不做 `--help`、argc rejection；有參數介面才做最小解析。Debug 輸出只走 `VERBOSE=1|yes|true` + `log_debug`。

### `set -e` 與展開陷阱

- 在 `if`、`while`、`!`、`&&`、`||` 中呼叫的函式，其內部 `set -e` 失效：此類函式中每個可失敗步驟顯式 `|| return`。
- 可失敗的 command substitution 先賦值給變數，再使用；不用 process substitution 承接可失敗的指令，改為先寫入 `mktemp` 檔或賦值。
- `pipefail` 下 `head`、`grep -q` 等提早關閉 pipe 會使上游 SIGPIPE（141）：改用不截斷的寫法或明確處理該狀態。
- 命令參數用陣列組裝，`"${args[@]}"` 展開，不依賴字串分詞。
- 路徑參數可能以 `-` 開頭：所有目標平台都支援時加 `--`，否則加 `./` 前綴（例：BSD `chmod` 不支援 `--`）。
- 檔名可能含空白／換行：`find -print0` + `while IFS= read -r -d '' f`。
- 解析指令輸出時設 `LC_ALL=C`。
- 會在 macOS 執行的程式碼不用 GNU-only 選項，或依 `host_os` 分支；路徑正規化用 `canonical_path`。

### 檢查

- 下一步本來就會立即明確失敗時不預檢。
- 預檢只用於條件分支，或在昂貴、長時間、不可逆、會留下部分副作用的流程開始前；集中於開頭一次，用 `require_*`。
- 每個 invariant（checksum、可執行性、版本、HTTP 狀態、ELF 屬性、package 可解析性）只驗一次。
- 不支援的 OS／架構在下載、安裝、修改任何檔案前以非零退出。

### 錯誤處理

- 不吞錯：無 silent fallback；契約未要求不做 retry／rollback。相容 fallback、刻意忽略錯誤、特殊 trap 須註明原因。
- `|| true` 只用於非致命 cleanup、package lifecycle、terminal recovery，禁用於主要操作與產物。
- 錯誤一律 `log_error` 並以非零退出。

### 程序與 signal

- 最終 foreground 程序在 `main` 內 `exec`。
- Parent 須存活或管理 background／daemon child 時：trap TERM、INT、HUP，轉送 signal 並 `wait`，不留孤兒。
- 整個程序只有一個 EXIT trap，由入口腳本擁有；新增 cleanup 時合併進同一 trap，不覆寫。

### 檔案系統

- 暫存用 `mktemp`／`mktemp -d`；script-owned 暫存在 EXIT trap 清除或明確移交。
- 刪除：路徑含外部輸入或計算結果且未經嚴格格式驗證 → `safe_rm_under_root`；`readonly` 固定路徑，或由已驗證不含 `/` 的名稱組成 → `rm -rf --`。
- 持久產物不可接受 partial update 時：在目的地同一 filesystem staging 後 `mv` atomic replace。
- 以 root 寫入使用者可寫位置（`$HOME`、`/tmp`、repo）前防 symlink：`canonical_path` + `require_under_root`，或確認目標非 symlink。
- Root 安裝的系統檔明確設定 owner 與 mode。
- 腳本可重複執行：重跑不得重複 append、重複建立或破壞已完成狀態。

### 下載與外部內容

- 下載到 `mktemp -d`，驗證後才使用。
- 固定 release：pin 版本並驗上游 SHA-256 或 signature；有 signature 優先。Latest：先解析具體版本，再驗該版本 checksum。
- Git moving branch：clone／fetch 後記錄實際 commit，不先 `ls-remote`；需 reproducible 才 pin commit。
- Package manager：遵循其 lock 與驗證機制。
- 外部 archive 解到新的空目錄，只取預期成員，不讓 archive 內容寫到目的地以外。
- 外部內容（API 回應、archive 內檔名、版本字串）不可信：用於路徑或指令前以嚴格格式驗證（例：`^[0-9A-Za-z._-]+$`）。JSON 用 `jq` 解析，不用 `grep`／`sed`。

### 權限與互動

- 需要 root 時入口處 `require_root` 一次；不在流程中途切換權限。
- 破壞性操作前 `confirm` 預設 `no`；無 tty 時採預設值，只有呼叫者明確 `--force` 才執行。

### Secret

- 建立前 `umask 077`；先建立 private parent directory 並顯式設 `0700`，再於其中建立 secret file 並顯式設 `0600`，之後才寫入內容。不假設 umask 能覆蓋 parent default ACL。
- Secret 不經 argv、log、錯誤訊息；用 stdin、fd、權限受限檔案，工具契約要求才用環境變數。互動輸入用 `read -rs`。
- 不覆蓋既有 release signing identity；破壞性重新產生器須在執行前 warning 並 `confirm`，名稱與文件不得暗示保留既有 identity。

### 輸出

- 一律用 `log_debug`／`log_info`／`log_success`／`log_warn`／`log_error`；`echo`／`printf` 只用於 stdout 回傳值或格式要求的輸出。
- Log 用 English sentence case、保留產品官方大小寫；進行中以 `...` 結尾；值前用冒號。

### Checker

- 可機械判定的規則由 ShellCheck（repo root `.shellcheckrc`）、shfmt（`.editorconfig`）、ast-grep（repo root `sgconfig.yml` 指向 upstream 同步的規則集）強制；違規訊息即規則，本文件不重述。
- 修改 shell 後執行：`shfmt -w`、`shellcheck`、`ast-grep scan`、`git diff --check`；POSIX `sh` 另加 `sh -n`。
- Checker 誤報：以行內 ignore 註明原因，不改寫規則集；規則本身有誤 → 修 upstream。
- ast-grep 依 repo 既有工具鏈安裝：有 `package.json` → devDependency `@ast-grep/cli`；Rust repo → 加入既有 linter 安裝腳本。
- JSON／YAML template 驗 rendered output；其他 machine-readable 設定用對應 parser 驗。
