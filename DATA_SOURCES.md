# 資料來源查證

規則：先查證再寫程式。每個模組只用官方來源；來源改版時，先更新這份文件。

| 模組 | 機關 | 端點 | 授權 | 金鑰 | 查證日期 | 狀態 |
|---|---|---|---|---|---|---|
| invoice | 財政部 | `https://invoice.etax.nat.gov.tw/invoice.xml` | 財政部稅務入口網「政府網站資料開放宣告」 | 免 | 2026-12-23 | 完成 |
| fuel | 台灣中油 | `https://vipmbr.cpc.com.tw/openData/MainProdListPrice` | 政府資料開放授權條款－第1版 | 免 | 2026-12-23 | 完成 |
| fx | 中央銀行 | `https://cpx.cbc.gov.tw/api/OpenData/FTDOpenData_Day` | 政府資料開放授權條款－第1版 | 免 | 2026-12-23 | 完成 |
| weather | 中央氣象署 | `https://opendata.cwa.gov.tw/api/v1/rest/datastore/F-C0032-001` | 政府資料開放授權條款－第1版 | 要 | 2026-12-23 | 介面已核對，**未用真金鑰實測** |
| transit | 交通部 TDX | `https://tdx.transportdata.tw/api/basic/v2/Rail/…` | 政府資料開放授權條款－第1版 | 要 | 2026-12-23 | 介面已核對，**未用真金鑰實測** |
| realestate | 內政部地政司 | `https://plvr.land.moi.gov.tw/Download…` | 政府資料開放授權條款－第1版 | 免 | 2026-12-23 | 完成 |

## 1. 統一發票

- 財政部電子發票網站提供的 RSS，每期一個 `<item>`，內容有特別獎、特獎、頭獎，涵蓋最近六期。
- 授權：[政府網站資料開放宣告](https://www.etax.nat.gov.tw/etwmain/site/open-data-statement)，無償、非專屬、得再授權，**使用時應註明出處**。
- 獎金與領獎期間和[115 年 9–10 月的公告頁](https://www.etax.nat.gov.tw/etw-main/ETW183W2_11509)核對一致。
- `增開六獎` 目前沒有出現在 RSS；程式會讀，但沒有真實樣本。

## 2. 油價

- 資料集：[中油主產品牌價](https://data.gov.tw/dataset/6339)，每 7 日更新。
- 牌價生效日期是民國年（`1151221`）。
- 台塑沒有找到開放授權的官方資料，不納入。

## 3. 匯率

- 資料集：[銀行間市場新臺幣對美元收盤匯率](https://data.gov.tw/dataset/7232)，日資料從 2008-01-02 開始。
- 只有美元。央行另有[主要貿易對手通貨](https://data.gov.tw/dataset/6563)的資料，但月更新、口徑不同，沒有混用。

## 4. 天氣

- 資料集：F-C0032-001「一般天氣預報－今明 36 小時天氣預報」，在[官方 API 文件](https://opendata.cwa.gov.tw/dist/opendata-swagger.html)核對過代碼與參數。
- 授權碼放在網址參數 `Authorization`。沒有或錯誤的授權碼回 401，已實測。
- 回應的內層欄位（`records.location[].weatherElement[].time[].parameter`）官方文件沒有列出，是依一般使用方式寫的；格式不符時會回 `SOURCE_CHANGED`，不會給錯的數字。

## 5. 臺鐵與高鐵

- 路徑與欄位取自 TDX 的 [OAS 文件](https://tdx.transportdata.tw/webapi/File/Swagger/V3/268fc230-2e04-471b-a728-a726167c1cfc)（公共運輸－軌道）：`Station`、`DailyTimetable/OD/{起}/to/{迄}/{日期}`、`ODFare/{起}/to/{迄}`。
- 認證：client credentials 換 token。錯誤的金鑰回 400 `invalid_client`，已實測。
- 顯名：沒有找到 TDX 對標示方式的額外規定，目前標示機關、平臺與資料集名稱。
- TDX 依使用次數計點，時刻表與票價快取 24 小時、車站 7 天。

## 6. 實價登錄

- 資料集：[本期發布之不動產買賣實價登錄批次資料](https://data.gov.tw/dataset/25119)，每月 1、11、21 日發布。
- 三種檔案：本期（約 2 MB）、各期（約 13 MB）、各季（約 17 MB），都是全國一包的 zip，裡面每縣市一個 UTF-8 CSV，前兩列是中英文標頭。
- 檔名：`<縣市代碼>_lvr_land_<a 買賣|b 預售屋|c 租賃>.csv`；縣市代碼與下載頁核對過；下載頁沒有列出連江縣，連江縣 `z`、澎湖縣 `x`、金門縣 `w` 是用季檔內的鄉鎮名稱確認的。
- 官方說明以查詢網站的動態資料為準，批次檔是發布當時的靜態內容。
