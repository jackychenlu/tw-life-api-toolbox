# SPEC — tw-life-api-toolbox 實作規格

給實作者（本地 Claude）的完整規格。動工前先讀 README.md 與 DATA_SOURCES.md。
鐵律：DATA_SOURCES.md 標「待確認」的項目，先完成查證並回填，才可寫該模組的程式。不得編造 endpoint、欄位或授權。
本文件中的 CLI／tool 名稱與回傳格式是「對外契約」，實作須照此交付；內部實作細節可調整，但調整要記錄在 PR 說明。

---


## 0. 實作時的修正

查證與實作後和原規格不同的地方，以這一節為準：

- **Runtime**：Node.js 22.12 以上（Node 20 已停止維護，commander 也不再支援）。
- **MCP SDK**：用 `@modelcontextprotocol/server` v2。官方已把 v1 的 `@modelcontextprotocol/sdk` 拆開，v2 不再帶 HTTP server 的一串相依。
- **相依**：另外用 `fflate` 解實價登錄的 zip，Node 沒有內建。
- **油價**：`effectiveUntil` 是依「每週一調整」推算，notes 有寫明。
- **統一發票**：官方 RSS 只有最近六期；查過的期別會永久留在快取，清理快取時也不刪。
- **大小上限**：每個回應 20 MB，實價登錄的批次檔 100 MB、解壓後 200 MB；超過就停止並回 `SOURCE_UNAVAILABLE`。
- **快取清理**：`tw-life cache` 顯示位置與大小，`tw-life cache prune` 刪除舊檔。只刪檔名符合本工具格式的檔案。
- **匯率**：一次取得 2008 年以來的全部日資料，查較早的日期不必重新下載。
- **票價**：高鐵只回單程全票（標準座、商務座、自由座），其他優惠票各有條件；臺鐵照 TDX 的票種名稱原樣回傳。
- **實價登錄**：
  - 沒指定月份時只讀最新一期（約十天）；指定月份時讀該季、下一季，以及還沒併入季檔的各期檔案。一次最多 12 個月。
  - 中位數只算含建物的交易，不含單獨的土地、車位和已解約的預售案，否則數字沒有意義。
  - 同一筆交易出現在多個檔案時，以較新的檔案為準。
- **安裝方式**：上架 npm 之前，用 GitHub Release 附的套件檔安裝。`npm install -g git+https://…` 會在建置時找不到 `tsc`，不能用。
- **測試樣本**：氣象署與 TDX 沒有金鑰可取得真實回應，樣本依官方 API 文件手寫，`tests/fixtures/README.md` 有標明。

## 1. 技術棧（建議，附理由）

| 項目 | 選擇 | 理由 |
|---|---|---|
| 語言 | TypeScript（strict） | MCP 官方 SDK 以 TS 最成熟；型別即文件，適合「有型別的查詢工具」定位 |
| Runtime | Node.js ≥ 20 | 內建 fetch、test runner 夠用；npx 分發門檻最低 |
| MCP | @modelcontextprotocol/sdk（stdio transport） | 官方 SDK；v1 只做 stdio，不做 HTTP server（避免使用者誤暴露） |
| CLI | commander 或同級輕量方案 | 子命令＋--json；不要自刻參數解析 |
| 驗證 | zod | MCP tool 輸入 schema 與外部回應解析共用同一套；外部資料一律先 parse 再用 |
| 測試 | vitest（或 node:test，二選一並固定） | fixture 驅動；CI 不打真實 API |
| 建置／發布 | tsup 或 tsc 直出；npm package，bin 名 tw-life | 單一 package 同時含 CLI、MCP、library export |
| Lint/Format | ESLint + Prettier（或 Biome，二選一） | 設定進版控，CI 檢查 |
| 快取 | 本機檔案快取（~/.cache/tw-life-api-toolbox/，遵循 XDG；Windows 用 %LOCALAPPDATA%） | 免資料庫；實價登錄批次檔也放這裡 |
| 相依原則 | 能用 Node 內建就不用套件；每個新相依要在 PR 說明用途 | 供應鏈最小化 |

不採用：Python（MCP/CLI 分發體驗較差、與 npx 生態不合）、常駐 server／資料庫（定位是本機工具）、任何需要使用者帳密的來源。

## 2. 目錄結構

```text
tw-life-api-toolbox/
├── README.md
├── SPEC.md
├── DATA_SOURCES.md
├── LICENSE                   # MIT
├── .gitignore
├── .env.example              # 只有變數名與申請連結註解，無真值
├── package.json
├── tsconfig.json
├── src/
│   ├── index.ts              # library export（core 型別＋各模組函式）
│   ├── cli.ts                # CLI 入口（薄殼）
│   ├── mcp.ts                # MCP server 入口（薄殼）
│   ├── core/
│   │   ├── result.ts         # ToolResult<T>、SourceMeta、attribution 組裝
│   │   ├── errors.ts         # TwLifeError 與錯誤碼 enum
│   │   ├── http.ts           # fetch wrapper：timeout、retry、遮罩 key 的 log
│   │   ├── cache.ts          # 檔案快取：get/set/TTL、原子寫入
│   │   ├── config.ts         # 環境變數讀取與缺 key 錯誤
│   │   └── format.ts         # CLI 人讀格式（表格／條列），與 JSON 共用同一資料
│   └── modules/
│       ├── invoice.ts        # 統一發票
│       ├── fuel.ts           # 油價
│       ├── fx.ts             # 匯率
│       ├── weather.ts        # 天氣（CWA）
│       ├── transit.ts        # 台鐵／高鐵（TDX，含 token 管理）
│       └── realestate.ts     # 實價登錄
├── tests/
│   ├── fixtures/             # 官方回應的去識別樣本（每個模組至少一份真實格式）
│   ├── invoice.test.ts
│   ├── fuel.test.ts
│   ├── fx.test.ts
│   ├── weather.test.ts
│   ├── transit.test.ts
│   ├── realestate.test.ts
│   └── core.test.ts
└── .github/workflows/ci.yml  # lint + typecheck + test（不打真實 API、不需 secrets）
```

每個模組檔案內部再分三層（同檔案即可，不必拆目錄）：fetchXxx()（打官方來源）→ parseXxx(raw)（zod 驗證＋轉成資料模型，純函式、可測）→ getXxx(args)（組裝 ToolResult，CLI/MCP 共用）。

## 3. 共通契約

### 3.1 回傳格式（所有功能一致）

```ts
interface ToolResult<T> {
  ok: true;
  data: T;
  source: {
    agency: string;        // 例："交通部中央氣象署"
    dataset: string;       // 例："今明36小時天氣預報"
    url: string;           // 官方來源頁或資料集頁（不是帶 key 的 API URL）
    license: string;       // 例："政府資料開放授權條款－第1版"
    attribution: string;   // 顯名聲明全文，可直接引用
  };
  dataTime: string | null; // 資料本身時間/期別，ISO 8601 或期別字串；無則 null 並在 note 說明
  fetchedAt: string;       // ISO 8601，實際抓取（或快取寫入）時間
  fromCache: boolean;
  notes?: string[];        // 但書：如「實際售價以各營業點公告為準」「申報制約落後1-2個月」
}
```

MCP tool 回傳：content 放人讀摘要文字，structuredContent 放上述 JSON（若 SDK 版本支援；不支援則只放 JSON 文字）。CLI：預設人讀格式，--json 輸出上述 JSON 全文。兩邊資料必須來自同一個 getXxx()，禁止各寫一份邏輯。

### 3.2 錯誤處理

```ts
type ErrorCode =
  | "MISSING_API_KEY"     // 缺環境變數；訊息含變數名＋申請頁 URL
  | "INVALID_API_KEY"     // 來源回 401/403
  | "INVALID_ARGUMENT"    // 使用者輸入錯誤（發票號碼非 8 碼、縣市不存在等）
  | "NOT_FOUND"           // 查無資料（該期未開獎、該區間無成交）
  | "SOURCE_UNAVAILABLE"  // 來源逾時/5xx/連不上
  | "SOURCE_CHANGED"      // 回應格式與預期不符（zod parse 失敗）——提示可能改版，請開 issue
  | "RATE_LIMITED";       // 來源回 429；不自動重試轟炸
```

- 每個錯誤含 code、message（繁中、白話、含下一步）、hint?。CLI 以非零 exit code 結束並印 message；MCP 以 isError: true 回傳同一訊息。
- HTTP：timeout 10 秒（實價登錄下載 60 秒）；僅對網路錯誤與 5xx 重試最多 2 次（間隔 500ms/1500ms）；429 與 4xx 不重試。
- key 遮罩：任何 log／錯誤訊息／URL 顯示，必須把 Authorization 參數值、Client Secret、Bearer token 換成 ***。寫一個 redact() 並有單元測試。
- 不吞錯誤、不回傳半套資料：parse 失敗就整筆 SOURCE_CHANGED，不要用 any 硬湊欄位。

### 3.3 快取策略（TTL 上限，依來源更新頻率）

| 模組 | 快取鍵 | TTL | 說明 |
|---|---|---|---|
| invoice | 期別 | 開獎後該期永久；「最新期」查詢 6 小時 | 歷史期號碼不會變 |
| fuel | 週（生效日期） | 12 小時 | 每週一生效；回傳標生效區間 |
| fx | 日期 | 歷史日期永久；最新值 6 小時 | 收盤價一日一筆 |
| weather | 縣市＋資料集 | 1 小時 | 預報一天更新數次；標預報時段 |
| transit | 起訖站＋日期＋車種 | 時刻表 24 小時；token 記憶體快取至到期前 60 秒 | 即時誤點不在 v1 範圍 |
| realestate | 旬／季別＋縣市 | 至下一公布日（1/11/21 日） | 批次檔落本機，查詢在本機做 |

--no-cache（CLI）與 tool 參數 refresh?: boolean 可強制重抓。快取檔案損壞視同未命中，不 crash。

### 3.4 設定（環境變數）

```bash
CWA_API_KEY        # 中央氣象署授權碼（weather 需要）
TDX_CLIENT_ID      # TDX API 金鑰（transit 需要）
TDX_CLIENT_SECRET
TW_LIFE_CACHE_DIR  # 選填，覆寫快取目錄
```

缺 key 時：只有用到該模組才報 MISSING_API_KEY，其他功能不受影響；MCP server 啟動不因缺 key 失敗。

## 4. 各模組規格

### 4.1 invoice（統一發票）— v0.1

- 前置：完成 DATA_SOURCES.md §1 查證（結構化資料集或公告頁擷取合規性）。查證結果決定 fetch 實作，parse 與對獎邏輯照本規格。
- 功能：
    - invoice_latest / tw-life invoice latest [--period 2026-09]：回傳期別、特別獎、特獎、頭獎（陣列）、增開六獎（陣列，可能空）、領獎期間（取不到則依規則推算並在 notes 標明）。
    - invoice_check / tw-life invoice check <8碼> [更多號碼...] [--period ...]：批次對獎；每張回傳中獎等級與金額或未中獎。
- 資料模型：

```ts
interface InvoicePeriod {
  period: string;            // "2026-09"（期別起始月，雙月一期：01/03/05/07/09/11）
  periodLabel: string;       // "115年09-10月"
  specialPrize: string;      // 特別獎 8 碼
  grandPrize: string;        // 特獎 8 碼
  firstPrizes: string[];     // 頭獎，預期 3 組
  extraSixthPrizes: string[];// 增開六獎 3 碼，可能為空陣列
  claimPeriod: { start: string; end: string } | null;
}
```

```ts
interface InvoiceCheckResult {
  number: string;
  matched: boolean;
  prizeName: string | null;  // "特別獎"|"特獎"|"頭獎"|"二獎"|...|"六獎"|"增開六獎"
  amountTwd: number | null;
}
```

- 對獎規則（實作前以財政部當期公告核對金額）：特別獎 8 碼全同 1,000 萬；特獎 8 碼全同 200 萬；頭獎 8 碼全同 20 萬；二至六獎為末 7/6/5/4/3 碼與任一頭獎末碼相同（4 萬／1 萬／4 千／1 千／200）；增開六獎末 3 碼相同 200。同一張只取最高獎。雲端發票專屬獎不在 v1 範圍（notes 提醒使用者另查財政部 App）。
- 輸入驗證：號碼必須為 8 位數字字串（保留前導零，不可轉 number）；期別格式錯誤回 INVALID_ARGUMENT 並給範例。

### 4.2 fuel（油價）— v0.1

- 前置：DATA_SOURCES.md §2 查證。只納入有開放授權的來源（預期為中油）；台塑預設不納入。
- fuel_prices / tw-life fuel：回傳生效區間（起訖日期）、92／95／98 無鉛與超級柴油的參考零售價（元／公升，數字）、與上週差額（若來源有提供或可由快取歷史計算；算不出來就 null，不猜）。notes 必含「實際零售價格以各營業點公告為準」。
- 若查證後只有網頁公告且擷取合規：parser 必須有 fixture 測試；不合規則本模組延後並在 README 標示，不可用第三方油價站代替。

### 4.3 fx（匯率）— v0.1

- 前置：DATA_SOURCES.md §3 查證。v0.1 只做中央銀行 NTD/USD 銀行間收盤匯率。
- fx_rate / tw-life fx [USD] [--date YYYY-MM-DD]：回傳幣別、匯率（TWD per USD）、資料日期、口徑說明。指定假日／無資料日期時回傳最近一個有資料的日期並在 notes 明示實際日期，不得假裝是當日。非 USD 幣別在查到官方來源前回 INVALID_ARGUMENT 並說明目前僅支援 USD。
- notes 必含：「銀行間收盤匯率，非銀行牌告、非即時報價」。

### 4.4 weather（天氣）— v0.2

- 來源：氣象署開放資料平臺 REST API（機制已確認，見 DATA_SOURCES.md §4）；資料集代碼實作時在平臺資料清單核對後寫入常數並註明查證日期。
- weather_forecast / tw-life weather <縣市>：今明 36 小時預報，依時段回傳天氣現象、降雨機率、最高／最低溫、舒適度。縣市名稱正規化：接受「台北／臺北／臺北市／台北市」等常見寫法，內部對照 22 縣市清單；對不到回 INVALID_ARGUMENT 並列出支援清單。
- 缺 CWA_API_KEY → MISSING_API_KEY，訊息含申請頁 https://opendata.cwa.gov.tw 與步驟摘要。

### 4.5 transit（台鐵／高鐵）— v0.2

- 來源：TDX（認證機制已確認，見 DATA_SOURCES.md §5）；各資料集 API 路徑以 TDX 線上 API 說明核對後寫入，並回填查證紀錄。
- Token 管理：client credentials 換 token，記憶體快取、到期前 60 秒刷新、並發請求共用同一次換 token（single-flight）；換 token 失敗的錯誤訊息不得包含 secret。
- tra_timetable / tw-life tra <起站> <訖站> [--date ...] [--time HH:MM]；thsr_timetable / tw-life thsr ...：回傳班次清單（車次、車種、發車／到站時間、行車時間；票價若 TDX 有提供才回傳，沒有就省略不編）。預設日期為今天（Asia/Taipei）、預設只回傳指定時間之後的班次（上限 10 班，可用 --limit 調整）。
- 站名比對：先抓車站清單（快取 7 天）做名稱→站碼對照；支援臺／台互通與常見別名（如「台北」→「臺北」）；模糊比對有多個候選時回 INVALID_ARGUMENT 並列候選，不擅自選一個。
- notes 必含：「時刻表以台鐵／高鐵官方公告為準，本工具不提供訂票」。

### 4.6 realestate（實價登錄）— v0.3

- 來源：內政部地政司批次資料（見 DATA_SOURCES.md §6）。設計為「下載批次檔到本機快取 → 本機查詢」，不逐次打官方站。
- realestate_search / tw-life realestate <縣市> [行政區] [--type sale|presale|rent] [--from YYYY-MM] [--to YYYY-MM] [--limit N]：
    - 首次查詢下載對應旬／季批次（顯示進度或至少在 notes 說明下載大小）；之後用本機檔。
    - 回傳：符合筆數、彙總統計（中位數總價、中位數單價 元／坪——由元／平方公尺 ×3.30579 換算並標示）、以及最多 limit（預設 20）筆明細（行政區、交易年月、總價、單價、建物型態、面積；預設不回傳完整門牌／地號，--include-address 才回傳且 notes 提醒使用規範）。
    - notes 必含：申報制落後說明、資料期別、顯名聲明。
- Parser 依真實檔案格式寫（編碼、雙列標頭、民國日期轉西元），fixture 用真實檔案裁切的少量列（去識別化門牌）。

## 5. CLI 介面總覽

```bash
tw-life invoice latest [--period YYYY-MM] [--json] [--no-cache]
tw-life invoice check <號碼...> [--period YYYY-MM] [--json]
tw-life fuel [--json]
tw-life fx [USD] [--date YYYY-MM-DD] [--json]
tw-life weather <縣市> [--json]
tw-life tra <起站> <訖站> [--date YYYY-MM-DD] [--time HH:MM] [--limit N] [--json]
tw-life thsr <起站> <訖站> [--date ...] [--time ...] [--limit N] [--json]
tw-life realestate <縣市> [行政區] [--type sale|presale|rent] [--from ...] [--to ...] [--limit N] [--json]
tw-life mcp            # 啟動 MCP server（stdio）
tw-life --help / --version
```

人讀格式原則：繁中標籤、數字加千分位、每段輸出結尾一行來源標示（資料來源：<機關> <資料集>，資料時間 <dataTime>）。錯誤印到 stderr。

## 6. MCP tools 總覽

| tool | 輸入（zod schema） | 說明要點（寫進 tool description） |
|---|---|---|
| invoice_latest | period? | 最新或指定期中獎號碼；含領獎期間 |
| invoice_check | numbers: string[], period? | 批次對獎；8 碼字串、保留前導零 |
| fuel_prices | — | 本週中油參考零售價與生效區間 |
| fx_rate | currency?="USD", date? | 央行 NTD/USD 收盤價，非即時牌告 |
| weather_forecast | county: string | 36 小時預報；需 CWA_API_KEY |
| tra_timetable | from, to, date?, time?, limit? | 台鐵時刻表；需 TDX key |
| thsr_timetable | 同上 | 高鐵時刻表；需 TDX key |
| realestate_search | county, district?, type?, from?, to?, limit? | 實價登錄彙總＋明細；申報制落後 1–2 個月 |

Tool description 必須寫明：資料來源、是否需 key、資料口徑但書。讓 AI 在呼叫前就知道限制，避免誤用（例：拿收盤匯率當即時報價）。

## 7. 測試要求

1. 每個模組至少一份真實格式 fixture（官方回應裁切、去識別、無 key），parser 測試以 fixture 為準；fixture 旁註明取得日期與來源頁。
2. 純邏輯全覆蓋：對獎規則（含增開六獎、取最高獎、前導零）、縣市／站名正規化、民國↔西元日期、坪數換算、redact()、快取 TTL 判斷。
3. 錯誤路徑測試：缺 key、401、429、逾時（mock fetch）、格式改版（壞 fixture）各至少一例，斷言錯誤碼與訊息含下一步。
4. CI 不打真實 API、不需 secrets：所有 HTTP 以 mock/fixture 注入；另提供 npm run test:live（手動、需自備 key）做端對端煙霧測試，不進 CI。
5. 覆蓋率目標：core＋modules 行覆蓋 ≥ 80%；達不到要在 PR 說明缺口。

## 8. 驗收標準（整體）

- [ ] npx tw-life-api-toolbox invoice check <真實號碼> 與財政部公告人工核對一致（至少驗一中獎、一未中獎）。
- [ ] 免 key 功能（invoice、realestate，及查證後確認免 key 者）在乾淨環境（無任何環境變數）可直接使用。
- [ ] 缺 key 時 weather/transit 回傳可行動錯誤（含申請連結），且不影響其他功能與 MCP server 啟動。
- [ ] 每筆回傳含 source／attribution／dataTime／fetchedAt；--json 與 MCP structuredContent 內容一致。
- [ ] repo 內無任何 key、token、個人資料；.env 在 .gitignore 內；log 與錯誤訊息經 redact 測試。
- [ ] DATA_SOURCES.md 每個已實作模組都有「查證完成」紀錄行；未查證的模組未被實作（或已降級並在 README 明示）。
- [ ] README 的快速開始指令逐條實測可跑（貼上即用）；CI（lint/typecheck/test）全綠。
- [ ] 快取生效：第二次相同查詢 fromCache: true 且不打網路（以 mock 計數或 --no-cache 對照驗證）。

## 9. 分階段里程碑

### MVP — v0.1（先能用）

1. 專案骨架：package.json、tsconfig、CI、core（result/errors/http/cache/config/redact）。
2. 查證 invoice／fuel／fx 三來源並回填 DATA_SOURCES.md；查證不過的模組依降級方案處理，不阻塞其他模組。
3. invoice（latest＋check）、fuel、fx 三模組＋CLI＋MCP 雙入口。
4. Fixture 測試＋README 快速開始實測。
    - 驗收：§8 中與 v0.1 相關項目全過；發 npm 0.1.0（或先以 GitHub repo 形式交付，npm 發布由維護者決定）。

### v0.2（需 key 的兩個）

1. weather（CWA）：縣市正規化、36 小時預報。
2. transit（TDX）：token 管理、站名對照、台鐵＋高鐵時刻表；查證 TDX 服務條款顯名要求並落實。
    - 驗收：自備 key 端對端實測（test:live）通過；缺 key／錯 key 錯誤訊息正確。

### v0.3（批次資料）

1. realestate：批次下載、本機快取、查詢與彙總、隱私預設（不回完整門牌）。
    - 驗收：以真實批次檔查詢一縣市一行政區，筆數與官方查詢頁抽查一致（容許申報落差並記錄）。

### v1.0（定版）

1. 文件：每個 tool／子命令的範例與欄位說明補齊；CHANGELOG 建立。
2. 錯誤碼與回傳格式凍結（之後變更走 semver major）。
3. npm 正式發布；評估上架 MCP registry；README 英文摘要與實際功能對齊。
    - 驗收：§8 全部項目通過。

之後（backlog，不承諾排程）
鄉鎮天氣預報、發票歷史期別完整支援、匯率歷史區間、TDX 公車／捷運、實價登錄地圖化輸出。每項新增前重走「查證→回填 DATA_SOURCES.md→fixture→實作」流程。

## 10. 安全與合規紅線

- 不收集、不上傳任何使用者資料；工具只向官方來源發出查詢請求。
- 不繞過來源的額度／審核機制（不用他人 key、不偽造身分、不高頻重試）；429 就停並回報。
- 不散布原始批次資料檔進 repo（實價登錄等只在本機快取）；fixture 僅少量去識別樣本。
- 顯名聲明不可省略；TDX 條款若有額外標示要求，照辦並記錄。
- 發現來源條款不允許某種用法時，以條款為準降級功能，並在 README／CHANGELOG 說明。
