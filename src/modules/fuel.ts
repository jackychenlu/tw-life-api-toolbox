import { z } from "zod";
import { cached, forever, stored, within } from "../core/cache.js";
import type { Context } from "../core/context.js";
import { addDays, fromRoc } from "../core/dates.js";
import { changed } from "../core/errors.js";
import { requestText } from "../core/http.js";
import { openData, type ToolResult } from "../core/result.js";

const URL = "https://vipmbr.cpc.com.tw/openData/MainProdListPrice";
const NAME = "中油牌價";
const SOURCE = openData("台灣中油股份有限公司", "中油主產品牌價", "https://data.gov.tw/dataset/6339");

const PRODUCTS = {
  gasoline92: "92無鉛汽油",
  gasoline95: "95無鉛汽油",
  gasoline98: "98無鉛汽油",
  superDiesel: "超級柴油",
} as const;
export type FuelKind = keyof typeof PRODUCTS;
const KINDS = Object.keys(PRODUCTS) as FuelKind[];

export interface FuelPrices {
  effectiveFrom: string;
  /** the Sunday before the next weekly change, worked out */
  effectiveUntil: string;
  /** NT$ per litre */
  prices: Record<FuelKind, number>;
  /** against the week before; null when that week was never looked up */
  changeFromLastWeek: Record<FuelKind, number> | null;
}

const Row = z.object({
  產品名稱: z.string(),
  計價單位: z.string(),
  參考牌價_金額: z.coerce.number().positive(),
  牌價生效日期: z.string(),
});

export function parseFuel(text: string): { effectiveFrom: string; prices: Record<FuelKind, number> } {
  let rows: z.infer<typeof Row>[];
  try {
    rows = z.array(Row).parse(JSON.parse(text));
  } catch {
    throw changed(NAME, "讀不出欄位");
  }
  const dates = new Set<string>();
  const prices = Object.fromEntries(
    KINDS.map((kind) => {
      const row = rows.find((r) => r.產品名稱.trim() === PRODUCTS[kind]);
      const date = row && fromRoc(row.牌價生效日期);
      if (!row || !date || row.計價單位.replace(/\s/g, "") !== "元/公升") throw changed(NAME, PRODUCTS[kind]);
      dates.add(date);
      return [kind, row.參考牌價_金額];
    }),
  ) as Record<FuelKind, number>;
  const [effectiveFrom, ...others] = dates;
  if (!effectiveFrom || others.length) throw changed(NAME, "生效日期不一致");
  return { effectiveFrom, prices };
}

export async function fuelPrices(ctx: Context): Promise<ToolResult<FuelPrices>> {
  const fetched = await cached(ctx, "fuel", within(12), async () => {
    const now = parseFuel(await requestText(ctx, { source: NAME, url: URL }));
    await ctx.cache.put(`fuel-${now.effectiveFrom}`, JSON.stringify(now), ctx.now());
    return now;
  });
  const { effectiveFrom, prices } = fetched.value;
  const before = await stored<typeof fetched.value>(ctx, `fuel-${addDays(effectiveFrom, -7)}`, forever);
  let changeFromLastWeek: FuelPrices["changeFromLastWeek"] = null;
  if (before) {
    changeFromLastWeek = Object.fromEntries(
      KINDS.map((k) => [k, Math.round((prices[k] - before.value.prices[k]) * 100) / 100]),
    ) as Record<FuelKind, number>;
  }
  const notes = ["中油自營站參考零售價，實際零售價格以各營業點公告為準"];
  notes.push("生效迄日依每週一調整的慣例推算");
  if (!changeFromLastWeek) notes.push("來源沒有上週價格；上週用這個工具查過才算得出差額");
  return {
    ok: true,
    data: { effectiveFrom, effectiveUntil: addDays(effectiveFrom, 6), prices, changeFromLastWeek },
    source: SOURCE,
    dataTime: effectiveFrom,
    fetchedAt: fetched.fetchedAt,
    fromCache: fetched.fromCache,
    notes,
  };
}
