<div align="center">

<h1>tw-life-api-toolbox 🧰</h1>

<p align="center">
  <img src="https://img.shields.io/badge/node-22.12%2B-339933?style=for-the-badge" alt="node: 22.12+">
  <img src="https://img.shields.io/badge/%E8%B3%87%E6%96%99%E4%BE%86%E6%BA%90-%E5%AE%98%E6%96%B9%E9%96%8B%E6%94%BE%E8%B3%87%E6%96%99-1f6feb?style=for-the-badge" alt="資料來源: 官方開放資料">
  <img src="https://img.shields.io/badge/mcp-%E6%94%AF%E6%8F%B4-6f42c1?style=for-the-badge" alt="mcp: 支援">
  <img src="https://img.shields.io/badge/%E6%8E%88%E6%AC%8A-MIT-30363d?style=for-the-badge" alt="授權: MIT">
</p>

查台灣的生活資料：<b>統一發票、油價、匯率、天氣、臺鐵高鐵、實價登錄</b>。<br>
在終端機用，或接到 Claude 等支援 MCP 的 AI 助理。

<br>

![tw-life --help 列出所有查詢指令](docs/help.png)

</div>

> **English:** Everyday Taiwan data from official open-data sources: receipt lottery, fuel prices, TWD/USD rate,
> weather, train timetables and real-estate deals. One set of queries, usable as a command line tool and as an MCP
> server. Every answer states its source, licence and data time. Output is in Traditional Chinese.

## 功能特色 🎯

- [x] **每筆結果都附來源**、授權、資料時間，以及是不是快取
- [x] **不會猜數字**：查不到或來源改版時會直接報錯
- [x] **直接連到官方網站**，沒有中間伺服器，也沒有遙測；快取存在自己的電腦
- [x] **一套功能兩種用法**：終端機指令和 MCP 工具
- [x] **多數查詢不用金鑰**

| 查什麼 | 來源 | 金鑰 | 狀態 |
|---|---|---|---|
| 統一發票號碼、批次對獎 | 財政部 | 免 | 可用 |
| 中油油價 | 台灣中油 | 免 | 可用 |
| 新臺幣對美元收盤匯率（2008 年起） | 中央銀行 | 免 | 可用 |
| 實價登錄：買賣、預售屋、租賃 | 內政部 | 免 | 可用 |
| 36 小時天氣預報 | 中央氣象署 | 要，免費 | 依官方文件完成，**還沒用真金鑰實測** |
| 臺鐵、高鐵時刻表與票價 | 交通部 TDX | 要，免費 | 依官方文件完成，**還沒用真金鑰實測** |

## 環境需求 📦

| 需要 | 用途 |
| :-- | :-- |
| Node.js 22.12 以上 | 執行 |
| 網路 | 第一次查詢；之後會先用快取 |
| 氣象署或 TDX 的免費金鑰 | 只有天氣和火車需要 |

## 快速開始 🚀

需要 Node.js 22.12 以上。還沒有上架 npm，從 GitHub Release 安裝：

```bash
npm install -g https://github.com/jackychenlu/tw-life-api-toolbox/releases/download/v0.3.0/tw-life-api-toolbox-0.3.0.tgz

tw-life invoice latest
tw-life fuel
```

```text
中油油價 2026-12-21 至 2026-12-27
  92 無鉛 31.2 元／公升
  95 無鉛 32.7 元／公升
  98 無鉛 34.7 元／公升
  超級柴油 29.9 元／公升
```

## 運作方式 🧭

```mermaid
flowchart LR
    U["你<br>終端機"] --> Q["tw-life<br>同一套查詢"]
    A["AI 助理"] <-->|"MCP"| Q
    Q --> C{"快取裡有？"}
    C -->|"有"| R["結果<br>附來源、授權、資料時間"]
    C -->|"沒有"| G["官方網站<br>財政部、中油、央行、<br>內政部、氣象署、TDX"]
    G -->|"格式正確"| R
    G -->|"查不到或改版"| E["直接報錯<br>不猜數字"]
```

## 指令 🎮

```bash
tw-life invoice latest --period 2026-09        # 期別寫兩個月裡的第一個月
tw-life invoice check 02096005 12345678        # 可以一次給很多張
tw-life fx --date 2026-12-01
tw-life realestate 臺北市 大安區               # 最新一期，約十天
tw-life realestate 臺北市 大安區 --from 2026-04 --to 2026-06
tw-life weather 臺北市
tw-life tra 臺北 臺中 --time 18:00
tw-life thsr 臺北 左營 --date 2026-12-31
```

都可以加 `--json` 輸出完整資料，或 `--no-cache` 重新查詢。

## 接到 AI 助理（MCP） 🤖

先照上面安裝，再把這段加進 MCP 設定（例如 Claude Desktop 的 `claude_desktop_config.json`）。沒有金鑰就不用寫 `env`，其他功能照常可用。

```json
{
  "mcpServers": {
    "tw-life": {
      "command": "tw-life",
      "args": ["mcp"],
      "env": {
        "CWA_API_KEY": "你的授權碼",
        "TDX_CLIENT_ID": "你的 Client Id",
        "TDX_CLIENT_SECRET": "你的 Client Secret"
      }
    }
  }
}
```

Claude Code 可以用 `claude mcp add tw-life -- tw-life mcp`。

| 工具 | 必填 | 選填 |
|---|---|---|
| `invoice_latest` | | `period` |
| `invoice_check` | `numbers` | `period` |
| `fuel_prices` | | |
| `fx_rate` | | `currency`、`date` |
| `weather_forecast` | `county` | |
| `tra_timetable`、`thsr_timetable` | `from`、`to` | `date`、`time`、`limit` |
| `realestate_search` | `county` | `district`、`type`、`from`、`to`、`limit`、`includeAddress` |

每個工具還有 `refresh`，設成 `true` 會跳過快取。

## 金鑰 🔑

只有天氣和火車需要，都是免費申請，只從環境變數讀。

| 環境變數 | 申請 |
|---|---|
| `CWA_API_KEY` | [氣象資料開放平臺](https://opendata.cwa.gov.tw) 註冊後取得授權碼 |
| `TDX_CLIENT_ID`、`TDX_CLIENT_SECRET` | [TDX 運輸資料流通服務](https://tdx.transportdata.tw) 註冊後在會員中心取得 |
| `TW_LIFE_CACHE_DIR` | 選填，改快取資料夾 |

## 快取 💾

存在 `~/.cache/tw-life-api-toolbox`（Windows 是 `%LOCALAPPDATA%\tw-life-api-toolbox`）。實價登錄的檔案最占空間，一季約 17 MB，不會自動刪除。

```bash
tw-life cache                    # 位置與大小
tw-life cache prune              # 刪掉 30 天以前存的
tw-life cache prune --days 0     # 全部刪掉
```

刪掉的下次查詢會重新下載。查過的發票期別會留著，因為官方只提供最近六期。

## 回傳格式 📄

```json
{
  "ok": true,
  "data": {},
  "source": { "agency": "", "dataset": "", "url": "", "license": "", "attribution": "" },
  "dataTime": "2026-12-21",
  "fetchedAt": "2026-12-23T04:00:00.000Z",
  "fromCache": false,
  "notes": []
}
```

這是 `--json` 和 MCP `structuredContent` 的內容。失敗時不會有 JSON：命令列把訊息寫到 stderr 並以 `1` 結束（指令打錯是 `2`），MCP 回 `isError`。訊息結尾有代碼：`MISSING_API_KEY`、`INVALID_API_KEY`、`INVALID_ARGUMENT`、`NOT_FOUND`、`SOURCE_UNAVAILABLE`、`SOURCE_CHANGED`、`RATE_LIMITED`。

## 使用前要知道 ⚠️

- **發票**：只有最近六期，不含雲端發票專屬獎。兌獎以財政部公告為準。
- **匯率**：銀行間收盤價，不是銀行換匯的牌告價。
- **火車**：表定時刻，不含誤點，也不能訂票。
- **實價登錄**：成交後才申報，最近一兩個月不完整。指定月份時每季要下載約 17 MB，第一次較慢；一次最多查 12 個月。門牌預設不顯示。

## 常見問題 🤔

### ❓ 出現 `MISSING_API_KEY`

天氣和火車需要金鑰，設定方式見[金鑰](#金鑰-)。其他查詢不受影響。

### ❓ 出現 `SOURCE_CHANGED`

官方網站改了格式，工具寧可報錯也不猜。請[回報](https://github.com/jackychenlu/tw-life-api-toolbox/issues/new/choose)。

### ❓ 我想要最新的資料，不要快取

加上 `--no-cache`；在 AI 助理裡，則是把工具的 `refresh` 設成 `true`。

### ❓ 舊的發票對不到獎

官方只提供最近六期。查過的期別會留在快取裡。

## 開發 🛠️

```bash
npm ci
npm run lint && npm run typecheck && npm test
npm run test:live     # 真的連到官方來源；沒有金鑰的會略過
```

參與開發請看 [CONTRIBUTING.md](CONTRIBUTING.md)；查到的資料和官方不同，請[回報資料錯誤](https://github.com/jackychenlu/tw-life-api-toolbox/issues/new/choose)。規格在 [SPEC.md](SPEC.md)，來源與授權的查證紀錄在 [DATA_SOURCES.md](DATA_SOURCES.md)。

## 授權 📝

程式碼採 [MIT](LICENSE)。資料屬於各機關，使用時請保留結果附上的來源標示。
