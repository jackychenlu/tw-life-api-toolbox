# 實作進度：tw-life-api-toolbox

依 [SPEC.md](https://github.com/jackychenlu/tw-life-api-toolbox/blob/main/SPEC.md) 的里程碑實作。

- [x] v0.1 — 骨架、發票、油價、匯率、CLI 與 MCP
- [ ] v0.2 — 天氣、臺鐵、高鐵：程式與測試完成，**缺真金鑰實測**
- [x] v0.3 — 實價登錄：用真實批次檔查過（臺北市大安區 2026-04 至 06 共 567 筆）；**筆數還沒和官方查詢頁人工比對**
- [ ] v1.0 — 等 v0.2 實測後凍結格式並定版；npm 發布由維護者決定

實測金鑰的方法：把 `.env.example` 複製成 `.env` 填好，再執行

```bash
npm run build && node --env-file=.env scripts/live.mjs
```

實作時修正的規格寫在 SPEC 第 0 節，來源查證在 DATA_SOURCES.md。
