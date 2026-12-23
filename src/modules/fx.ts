import { z } from "zod";
import { cached, within } from "../core/cache.js";
import type { Context } from "../core/context.js";
import { addDays, checkDate, isDate, taipeiDate } from "../core/dates.js";
import { changed, invalid, notFound } from "../core/errors.js";
import { requestText } from "../core/http.js";
import { openData, type ToolResult } from "../core/result.js";

const URL = "https://cpx.cbc.gov.tw/api/OpenData/FTDOpenData_Day";
const NAME = "中央銀行匯率";
const SOURCE = openData("中央銀行", "銀行間市場新臺幣對美元收盤匯率", "https://data.gov.tw/dataset/7232");

export interface FxRate {
  currency: "USD";
  /** NT$ for one US dollar */
  rate: number;
  date: string;
}

type Day = [date: string, rate: number];

const Rows = z.array(z.object({ 日期: z.string(), NTD_USD: z.coerce.number().positive() })).min(1);

export function parseFx(text: string): Day[] {
  try {
    const days = Rows.parse(JSON.parse(text)).map((row): Day => {
      const date = row.日期.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
      if (!isDate(date)) throw new Error(row.日期);
      return [date, row.NTD_USD];
    });
    return days.sort(([a], [b]) => a.localeCompare(b));
  } catch {
    throw changed(NAME, "讀不出日期或匯率");
  }
}

export async function fxRate(
  ctx: Context,
  args: { currency?: string; date?: string } = {},
): Promise<ToolResult<FxRate>> {
  const currency = (args.currency ?? "USD").toUpperCase();
  if (currency !== "USD")
    throw invalid(`目前只支援美元（USD），沒有 ${currency}`, "央行這份資料只有新臺幣對美元");
  const wanted = args.date && checkDate(args.date);
  const today = taipeiDate(ctx.now());
  if (wanted && wanted > today) throw invalid(`${wanted} 還沒到`, "請給今天或更早的日期");
  // one file holds every day since 2008; a day well inside it needs no newer file
  const fetched = await cached(
    ctx,
    "fx-usd",
    (storedAt, now) => within(6)(storedAt, now) || (!!wanted && wanted < addDays(taipeiDate(storedAt), -7)),
    async () => parseFx(await requestText(ctx, { source: NAME, url: URL, timeoutMs: 20_000 })),
  );
  const day = fetched.value.findLast(([date]) => !wanted || date <= wanted);
  if (!day) throw notFound(`沒有 ${wanted} 的匯率`, `資料從 ${fetched.value[0]?.[0]} 開始`);
  const notes = ["銀行間收盤匯率，非銀行牌告、非即時報價"];
  if (wanted && day[0] !== wanted)
    notes.unshift(`${wanted} 沒有資料（假日或尚未公布），這是 ${day[0]} 的匯率`);
  return {
    ok: true,
    data: { currency: "USD", rate: day[1], date: day[0] },
    source: SOURCE,
    dataTime: day[0],
    fetchedAt: fetched.fetchedAt,
    fromCache: fetched.fromCache,
    notes,
  };
}
