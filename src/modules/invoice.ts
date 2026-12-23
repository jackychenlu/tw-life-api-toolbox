import { cached, forever, stored, within } from "../core/cache.js";
import type { Context } from "../core/context.js";
import { addMonths } from "../core/dates.js";
import { changed, invalid, notFound } from "../core/errors.js";
import { requestText } from "../core/http.js";
import type { Source, ToolResult } from "../core/result.js";

const FEED = "https://invoice.etax.nat.gov.tw/invoice.xml";
const NAME = "財政部統一發票中獎號碼";

const SOURCE: Source = {
  agency: "財政部",
  dataset: "統一發票中獎號碼",
  url: "https://www.etax.nat.gov.tw/etw-main/ETW183W1",
  license: "財政部稅務入口網「政府網站資料開放宣告」（無償、非專屬、得再授權，使用時應註明出處）",
  attribution: "資料來源：財政部稅務入口網「統一發票中獎號碼」（https://www.etax.nat.gov.tw）",
};

export interface InvoicePeriod {
  /** first month of the two, e.g. 2026-09 */
  period: string;
  periodLabel: string;
  specialPrize: string;
  grandPrize: string;
  firstPrizes: string[];
  extraSixthPrizes: string[];
  claimPeriod: { start: string; end: string };
}

export interface InvoiceCheckResult {
  number: string;
  matched: boolean;
  prizeName: string | null;
  amountTwd: number | null;
}

export interface InvoiceCheck {
  period: string;
  periodLabel: string;
  claimPeriod: { start: string; end: string };
  results: InvoiceCheckResult[];
}

/** Prizes are claimed from the 6th of the month after the draw, for three months. */
function claimPeriod(period: string) {
  return { start: `${addMonths(period, 3)}-06`, end: `${addMonths(period, 6)}-05` };
}

export function parseInvoiceFeed(xml: string): InvoicePeriod[] {
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1] ?? "");
  const periods = items.map((item) => {
    const title = /<title>\s*(?:<!\[CDATA\[)?\s*(\d{2,3})年\s*(\d{2})\s*[~-]\s*(\d{2})月/.exec(item);
    const text = /<description>([\s\S]*?)<\/description>/.exec(item)?.[1] ?? "";
    if (!title) throw changed(NAME, "看不懂期別");
    const numbers = (label: string, digits: number) => {
      const line = new RegExp(`(?:^|[>\\s])${label}[：:]([^<]*)`).exec(text)?.[1] ?? "";
      const found = line.split(/[、,\s]+/).filter(Boolean);
      if (found.some((n) => !new RegExp(`^\\d{${digits}}$`).test(n))) throw changed(NAME, `${label}號碼不對`);
      return found;
    };
    const [special, ...moreSpecial] = numbers("特別獎", 8);
    const [grand, ...moreGrand] = numbers("特獎", 8);
    const firstPrizes = numbers("頭獎", 8);
    if (!special || !grand || !firstPrizes.length || moreSpecial.length || moreGrand.length) {
      throw changed(NAME, "獎項數量不對");
    }
    const period = `${Number(title[1]) + 1911}-${title[2]}`;
    return {
      period,
      periodLabel: `${title[1]}年${title[2]}-${title[3]}月`,
      specialPrize: special,
      grandPrize: grand,
      firstPrizes,
      extraSixthPrizes: numbers("增開六獎", 3),
      claimPeriod: claimPeriod(period),
    };
  });
  if (!periods.length) throw changed(NAME, "沒有任何一期");
  return periods.sort((a, b) => b.period.localeCompare(a.period));
}

const LOWER = [
  [7, "二獎", 40_000],
  [6, "三獎", 10_000],
  [5, "四獎", 4_000],
  [4, "五獎", 1_000],
  [3, "六獎", 200],
] as const;

/** The best prize one number wins; a number is paid once. */
export function checkNumber(number: string, period: InvoicePeriod): InvoiceCheckResult {
  const win = (prizeName: string, amountTwd: number) => ({ number, matched: true, prizeName, amountTwd });
  if (number === period.specialPrize) return win("特別獎", 10_000_000);
  if (number === period.grandPrize) return win("特獎", 2_000_000);
  if (period.firstPrizes.includes(number)) return win("頭獎", 200_000);
  for (const [digits, name, amount] of LOWER) {
    if (period.firstPrizes.some((first) => first.slice(-digits) === number.slice(-digits)))
      return win(name, amount);
  }
  if (period.extraSixthPrizes.includes(number.slice(-3))) return win("增開六獎", 200);
  return { number, matched: false, prizeName: null, amountTwd: null };
}

function checkPeriod(period: string): string {
  if (!/^\d{4}-(01|03|05|07|09|11)$/.test(period)) {
    throw invalid(`期別「${period}」不對`, "寫成兩個月裡的第一個月，例如 9-10 月是 2026-09");
  }
  return period;
}

const NOTES = [
  "雲端發票專屬獎不在查詢範圍，請到財政部電子發票整合服務平台或統一發票兌獎 App 查詢",
  "領獎期間依給獎規則推算（開獎次月 6 日起三個月），以財政部公告為準",
];

export async function invoiceLatest(
  ctx: Context,
  args: { period?: string } = {},
): Promise<ToolResult<InvoicePeriod>> {
  const wanted = args.period && checkPeriod(args.period);
  // the numbers of a past draw never change; the feed only goes back six draws
  const known =
    wanted && !ctx.refresh ? await stored<InvoicePeriod>(ctx, `invoice-${wanted}`, forever) : null;
  const fetched = known
    ? { ...known, value: [known.value] }
    : await cached(ctx, "invoice-feed", within(6), async () => {
        const periods = parseInvoiceFeed(await requestText(ctx, { source: NAME, url: FEED }));
        for (const p of periods) await ctx.cache.put(`invoice-${p.period}`, JSON.stringify(p), ctx.now());
        return periods;
      });
  const data = wanted ? fetched.value.find((p) => p.period === wanted) : fetched.value[0];
  if (!data) {
    const oldest = fetched.value.at(-1)?.period;
    throw notFound(`查不到 ${wanted} 這一期`, `可能還沒開獎；官方只提供最近幾期，目前最舊是 ${oldest}`);
  }
  return {
    ok: true,
    data,
    source: SOURCE,
    dataTime: data.period,
    fetchedAt: fetched.fetchedAt,
    fromCache: fetched.fromCache,
    notes: NOTES,
  };
}

export async function invoiceCheck(
  ctx: Context,
  args: { numbers: string[]; period?: string },
): Promise<ToolResult<InvoiceCheck>> {
  if (!args.numbers.length) throw invalid("沒有發票號碼", "給至少一個 8 位數號碼，例如 12345678");
  const bad = args.numbers.filter((n) => !/^\d{8}$/.test(n));
  if (bad.length)
    throw invalid(`號碼不是 8 位數字：${bad.join("、")}`, "不用寫前面兩個英文字母，開頭的 0 要保留");
  const latest = await invoiceLatest(ctx, { period: args.period });
  const { period, periodLabel, claimPeriod } = latest.data;
  const results = args.numbers.map((n) => checkNumber(n, latest.data));
  return { ...latest, data: { period, periodLabel, claimPeriod, results } };
}
