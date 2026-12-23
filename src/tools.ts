import { z } from "zod";
import type { Context } from "./core/context.js";
import type { ToolResult } from "./core/result.js";
import { fuelPrices } from "./modules/fuel.js";
import { fxRate } from "./modules/fx.js";
import { type InvoicePeriod, invoiceCheck, invoiceLatest } from "./modules/invoice.js";
import { realestateSearch } from "./modules/realestate.js";
import { type Timetable, thsrTimetable, traTimetable } from "./modules/transit.js";
import { weatherForecast } from "./modules/weather.js";

/** One query, used by the command line and the MCP server alike. */
export interface Tool<I extends z.ZodObject = z.ZodObject, T = unknown> {
  name: string;
  title: string;
  description: string;
  input: I;
  run: (ctx: Context, args: z.infer<I>) => Promise<ToolResult<T>>;
  /** the data as lines to read */
  text: (data: T) => string[];
}
const tool = <I extends z.ZodObject, T>(t: Tool<I, T>) => t;

const n = (value: number) => value.toLocaleString("en-US");
const twd = (value: number | null) => (value === null ? "無" : `NT$${n(value)}`);
const limit = (max: number, normal: number) =>
  z.number().int().min(1).max(max).optional().describe(`最多幾筆，預設 ${normal}`);

const period = z
  .string()
  .optional()
  .describe("期別：兩個月裡的第一個月，例如 9-10 月是 2026-09；省略是最新一期");
const claim = (p: Pick<InvoicePeriod, "claimPeriod">) =>
  `領獎期間 ${p.claimPeriod.start} 至 ${p.claimPeriod.end}`;

const stops = z.object({
  from: z.string().min(1).describe("起站，例如 臺北"),
  to: z.string().min(1).describe("迄站，例如 臺中"),
  date: z.string().optional().describe("YYYY-MM-DD，預設今天（臺灣時間）"),
  time: z.string().optional().describe("HH:MM，只列這個時間之後的班次；查今天時預設是現在"),
  limit: limit(100, 10),
});
const trains = (d: Timetable) => [
  `${d.system} ${d.from} → ${d.to}　${d.date}${d.after ? ` ${d.after} 之後` : ""}（${d.trains.length}/${d.total} 班）`,
  ...d.trains.map((t) => {
    const time = `${Math.floor(t.minutes / 60)}:${String(t.minutes % 60).padStart(2, "0")}`;
    const parts = [t.trainNo, t.trainType, `往${t.terminus}`, t.suspended && "【停駛】"].filter(Boolean);
    return `  ${t.departure} → ${t.arrival}（${time}）  ${parts.join(" ")}`;
  }),
  ...(d.fares ? [`票價：${d.fares.map((f) => `${f.ticket} ${twd(f.priceTwd)}`).join("、")}`] : []),
];

export const tools = {
  invoice_latest: tool({
    name: "invoice_latest",
    title: "統一發票中獎號碼",
    description:
      "查統一發票最新一期或指定期別的中獎號碼與領獎期間。來源：財政部，免金鑰。只有最近約六期；不含雲端發票專屬獎。",
    input: z.object({ period }),
    run: invoiceLatest,
    text: (d) => [
      `統一發票 ${d.periodLabel}`,
      `  特別獎 ${d.specialPrize}（1,000 萬）`,
      `  特獎   ${d.grandPrize}（200 萬）`,
      `  頭獎   ${d.firstPrizes.join("、")}（20 萬）`,
      ...(d.extraSixthPrizes.length ? [`  增開六獎 ${d.extraSixthPrizes.join("、")}（200 元）`] : []),
      claim(d),
    ],
  }),
  invoice_check: tool({
    name: "invoice_check",
    title: "統一發票對獎",
    description:
      "批次對統一發票。號碼是 8 位數字的字串，開頭的 0 要保留，不含英文字母。同一張只算最高的獎。來源：財政部，免金鑰。不含雲端發票專屬獎，所以「沒中」不代表雲端發票專屬獎也沒中。",
    input: z.object({
      numbers: z.array(z.string()).min(1).max(500).describe("8 位數發票號碼"),
      period,
    }),
    run: invoiceCheck,
    text: (d) => [
      `對獎 ${d.periodLabel}`,
      ...d.results.map(
        (r) => `  ${r.number}  ${r.matched ? `中 ${r.prizeName}，${twd(r.amountTwd)}` : "沒中"}`,
      ),
      claim(d),
    ],
  }),
  fuel_prices: tool({
    name: "fuel_prices",
    title: "中油油價",
    description:
      "本週中油 92／95／98 無鉛汽油與超級柴油的參考零售價（元／公升）與生效期間。來源：台灣中油，免金鑰。不含台塑。",
    input: z.object({}),
    run: (ctx) => fuelPrices(ctx),
    text: (d) => {
      const change = d.changeFromLastWeek;
      const line = (label: string, kind: keyof typeof d.prices) => {
        const diff = change ? `（${change[kind] >= 0 ? "+" : ""}${change[kind].toFixed(1)}）` : "";
        return `  ${label} ${d.prices[kind].toFixed(1)} 元／公升${diff}`;
      };
      return [
        `中油油價 ${d.effectiveFrom} 至 ${d.effectiveUntil}`,
        line("92 無鉛", "gasoline92"),
        line("95 無鉛", "gasoline95"),
        line("98 無鉛", "gasoline98"),
        line("超級柴油", "superDiesel"),
      ];
    },
  }),
  fx_rate: tool({
    name: "fx_rate",
    title: "新臺幣對美元匯率",
    description:
      "新臺幣對美元的銀行間收盤匯率，可查 2008 年以來任一天。來源：中央銀行，免金鑰。這是每日收盤價，不是即時報價，也不是銀行換匯的牌告價；只支援 USD。",
    input: z.object({
      currency: z.string().optional().describe("目前只支援 USD"),
      date: z.string().optional().describe("YYYY-MM-DD；假日會回前一個有資料的日期"),
    }),
    run: fxRate,
    text: (d) => [`1 ${d.currency} = ${d.rate.toFixed(3)} TWD（${d.date} 收盤）`],
  }),
  weather_forecast: tool({
    name: "weather_forecast",
    title: "天氣預報",
    description:
      "臺灣各縣市今明 36 小時天氣預報：天氣現象、降雨機率、溫度、舒適度。來源：中央氣象署，需要 CWA_API_KEY（免費）。",
    input: z.object({ county: z.string().min(1).describe("縣市，例如 臺北市；新竹、嘉義要寫明市或縣") }),
    run: weatherForecast,
    text: (d) => [
      `${d.county} 天氣預報`,
      ...d.slots.map((s) => {
        const when = `${s.start.slice(5, 16).replace("T", " ")} → ${s.end.slice(5, 16).replace("T", " ")}`;
        return `  ${when}  ${s.weather}  ${s.minTempC}–${s.maxTempC}°C  降雨 ${s.rainChancePercent}%  ${s.comfort}`;
      }),
    ],
  }),
  tra_timetable: tool({
    name: "tra_timetable",
    title: "臺鐵時刻表",
    description:
      "臺鐵兩站之間的直達班次、行車時間與票價。來源：交通部 TDX，需要 TDX_CLIENT_ID／TDX_CLIENT_SECRET（免費）。是表定時刻，不含即時誤點，也不能訂票。",
    input: stops,
    run: traTimetable,
    text: trains,
  }),
  thsr_timetable: tool({
    name: "thsr_timetable",
    title: "高鐵時刻表",
    description:
      "高鐵兩站之間的班次、行車時間與單程全票票價。來源：交通部 TDX，需要 TDX_CLIENT_ID／TDX_CLIENT_SECRET（免費）。是表定時刻，不含即時誤點與剩餘座位，也不能訂票。",
    input: stops,
    run: thsrTimetable,
    text: trains,
  }),
  realestate_search: tool({
    name: "realestate_search",
    title: "實價登錄",
    description:
      "查一個縣市（可再指定行政區）的實價登錄：筆數、總價與每坪單價中位數、明細。來源：內政部，免金鑰。申報制，最近一兩個月不完整。省略月份時只看最新一期（約十天）；指定月份會下載整季檔案（每個約 17 MB），第一次較慢。",
    input: z.object({
      county: z.string().min(1).describe("縣市，例如 臺北市"),
      district: z.string().optional().describe("行政區，例如 大安區"),
      type: z.enum(["sale", "presale", "rent"]).optional().describe("買賣（預設）、預售屋、租賃"),
      from: z.string().optional().describe("成交月份從 YYYY-MM"),
      to: z.string().optional().describe("成交月份到 YYYY-MM，預設這個月；一次最多 12 個月"),
      limit: limit(200, 20),
      includeAddress: z.boolean().optional().describe("明細附上區段化門牌，預設不附"),
    }),
    run: realestateSearch,
    text: (d) => {
      const type = { sale: "買賣", presale: "預售屋", rent: "租賃" }[d.type];
      const when = d.from ? `${d.from} 至 ${d.to}` : "最新一期";
      return [
        `${d.county}${d.district ?? ""} ${type}，${when}：${n(d.count)} 筆`,
        `  含建物 ${n(d.stats.count)} 筆，總額中位數 ${twd(d.stats.medianTotalTwd)}，單價中位數 ${twd(d.stats.medianUnitPerPingTwd)}／坪`,
        ...d.deals.map((x) => {
          const unit = x.unitPerPingTwd === null ? "" : `（${twd(x.unitPerPingTwd)}／坪）`;
          const area = x.buildingPing ? `${x.buildingPing} 坪` : x.landPing && `土地 ${x.landPing} 坪`;
          const parts = [x.date, x.district, x.target, x.buildingType, area, twd(x.totalTwd) + unit];
          return `  ${[...parts, x.address, x.cancelled && "【已解約】"].filter(Boolean).join("  ")}`;
        }),
      ];
    },
  }),
};

/** What a person reads: the data, then the caveats and where it came from. */
export function toText<T>(t: { text: (data: T) => string[] }, result: ToolResult<T>): string {
  return [
    ...t.text(result.data),
    ...(result.notes ?? []).map((note) => `※ ${note}`),
    `${result.source.attribution}，資料時間 ${result.dataTime ?? "未提供"}`,
  ].join("\n");
}
