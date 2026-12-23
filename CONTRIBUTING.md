# 參與開發

需要 Node.js 22.12 以上。

```bash
npm ci
npm run lint && npm run typecheck && npm test
npm run test:live     # 真的連到官方來源；沒有金鑰的會略過
```

`npm test` 全部離線，樣本在 `tests/fixtures/`。

## 資料來源

- 只用官方開放資料。新增來源前，先把網址、授權、更新頻率和查證日期寫進 [DATA_SOURCES.md](DATA_SOURCES.md)。
- 不編造欄位。來源的格式和預期不同時要回 `SOURCE_CHANGED`，不要猜。
- 樣本只留測試需要的幾筆，去掉可以識別個人的內容。不要把整份原始資料放進 repo。
- 測試和範例不能有真的金鑰。

## 送 PR

- 先開 issue 談一下比較大的改動，免得白做。
- 一個 PR 做一件事，行為有變就要有測試。
- 和 [SPEC.md](SPEC.md) 不同時，兩邊一起改。
- 使用者看得到的改動，在 [CHANGELOG.md](CHANGELOG.md) 的「未發布」加一行。
- 說明文件用繁體中文，程式碼註解用英文。

## 更新相依套件

開發工具的版本鎖在 `package-lock.json`，GitHub Actions 鎖在 commit SHA。Dependabot 每週檢查一次，發布未滿 7 天的版本會先等等。

資料有誤請用「資料錯誤」範本回報，安全性問題請看 [SECURITY.md](SECURITY.md)。
