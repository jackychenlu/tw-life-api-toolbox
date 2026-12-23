import { unzipSync } from "fflate";
import { cached, type Fresh, forever, within } from "../core/cache.js";
import type { Context } from "../core/context.js";
import { parseCsv } from "../core/csv.js";
import { addMonths, fromRoc, taipeiDate } from "../core/dates.js";
import { changed, invalid, notFound, TwLifeError } from "../core/errors.js";
import { request, requestText, tooLarge } from "../core/http.js";
import { COUNTIES, county, normalizePlace } from "../core/places.js";
import { openData, type ToolResult } from "../core/result.js";

const BASE = "https://plvr.land.moi.gov.tw";
const NAME = "實價登錄";
const SOURCE = openData(
  "內政部地政司",
  "不動產成交案件實際資訊（實價登錄）批次資料",
  "https://plvr.land.moi.gov.tw/DownloadOpenData",
);
const PING = 3.30579; // square metres in one 坪
const MAX_MONTHS = 12;
// a season is about 17 MB
const MAX_ZIP_BYTES = 100_000_000;
const MAX_UNZIPPED_BYTES = 200_000_000;

export type DealType = "sale" | "presale" | "rent";
const FILES: Record<DealType, string> = { sale: "a", presale: "b", rent: "c" };

export interface Deal {
  district: string;
  /** what changed hands, e.g. 房地(土地+建物) */
  target: string;
  date: string;
  /** NT$; a month's rent for rent */
  totalTwd: number;
  unitPerPingTwd: number | null;
  buildingType: string;
  buildingPing: number;
  landPing: number;
  /** presale contracts later called off */
  cancelled?: true;
  address?: string;
}
interface StoredDeal extends Deal {
  id: string;
  address: string;
}

export interface RealEstate {
  county: string;
  district: string | null;
  type: DealType;
  from: string | null;
  to: string | null;
  /** which published files were read */
  batches: string[];
  count: number;
  /** over buildings only: land and parking spaces alone would skew the middle */
  stats: { count: number; medianTotalTwd: number | null; medianUnitPerPingTwd: number | null };
  deals: Deal[];
}

const toPing = (squareMetres: number) => Math.round((squareMetres / PING) * 100) / 100;

/** One main table of a batch. The second line is an English heading. */
export function parseDeals(csv: string): StoredDeal[] {
  const [head, english, ...rows] = parseCsv(csv);
  if (!head || !english || !/^The /.test(english[0] ?? "")) throw changed(NAME, "標頭");
  const column = (...names: string[]) => {
    const index = head.findIndex((h) => names.includes(h.trim()));
    if (index < 0) throw changed(NAME, `沒有「${names[0]}」欄`);
    return index;
  };
  const at = {
    district: column("鄉鎮市區"),
    target: column("交易標的"),
    address: column("土地位置建物門牌"),
    date: column("交易年月日", "租賃年月日"),
    type: column("建物型態"),
    building: column("建物移轉總面積平方公尺", "建物總面積平方公尺"),
    land: column("土地移轉總面積平方公尺", "土地面積平方公尺"),
    total: column("總價元", "總額元"),
    unit: column("單價元平方公尺"),
    id: column("編號"),
  };
  const cancelled = head.indexOf("解約情形");
  const out: StoredDeal[] = [];
  for (const row of rows) {
    if (row.length === 1 && !row[0]) continue;
    if (row.length !== head.length) throw changed(NAME, "欄數不一致");
    const cell = (index: number) => row[index]?.trim() ?? "";
    // a handful of records carry an impossible date: they cannot be placed in a month
    const date = fromRoc(cell(at.date));
    if (!date) continue;
    const total = Number(cell(at.total));
    const building = Number(cell(at.building));
    const land = Number(cell(at.land));
    const unit = Number(cell(at.unit));
    if (![total, building, land, unit].every(Number.isFinite)) throw changed(NAME, "金額或面積不是數字");
    out.push({
      id: cell(at.id),
      district: cell(at.district),
      target: cell(at.target),
      address: cell(at.address),
      date,
      totalTwd: total,
      unitPerPingTwd: unit > 0 ? Math.round(unit * PING) : null,
      buildingType: cell(at.type),
      buildingPing: toPing(building),
      landPing: toPing(land),
      ...(cancelled >= 0 && cell(cancelled) && { cancelled: true }),
    });
  }
  return out;
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.length >> 1;
  const high = sorted[middle] as number;
  return sorted.length % 2 ? high : Math.round(((sorted[middle - 1] as number) + high) / 2);
}

/** New files come out on the 1st, 11th and 21st; on such a day look again after a few hours. */
export const untilNextRelease: Fresh = (storedAt, now) => {
  const release = (at: Date) => {
    const date = taipeiDate(at);
    const day = Number(date.slice(8));
    return date.slice(0, 8) + (day >= 21 ? "21" : day >= 11 ? "11" : "01");
  };
  if (release(storedAt) !== release(now)) return false;
  return taipeiDate(storedAt) !== release(now) || within(6)(storedAt, now);
};

interface Batch {
  label: string;
  path: string;
  /** a file whose content is settled */
  settled: boolean;
}

const quarterOf = (month: string) => ({
  year: Number(month.slice(0, 4)) - 1911,
  quarter: Math.ceil(Number(month.slice(5, 7)) / 3),
});
const seasonCode = (month: string) => `${quarterOf(month).year}S${quarterOf(month).quarter}`;

const CURRENT: Batch = { label: "本期", path: "Download?type=zip&fileName=lvr_landcsv.zip", settled: false };

/**
 * The files holding deals of these months. A deal is registered up to a month or so after it is made, so
 * the season after is read too. What no season covers yet is in the ten-day files published since: the one
 * of the 11th after a quarter still belongs to that quarter, and none before the first month can matter.
 */
export function chooseBatches(from: string, to: string, seasons: string[], releases: string[]): Batch[] {
  const wanted: string[] = [];
  for (let month = from; seasonCode(month) !== seasonCode(addMonths(to, 6)); month = addMonths(month, 1)) {
    if (!wanted.includes(seasonCode(month))) wanted.push(seasonCode(month));
  }
  const batches = wanted
    .filter((s) => seasons.includes(s))
    .map((s) => ({
      label: `${s.replace("S", "年第")}季`,
      path: `DownloadSeason?season=${s}&type=zip&fileName=lvr_landcsv.zip`,
      settled: true,
    }));
  if (wanted.every((s) => seasons.includes(s))) return batches;
  const newest = seasons.toSorted().at(-1) ?? "";
  const covered = /^(\d+)S(\d)$/.exec(newest);
  const next = covered ? addMonths(`${Number(covered[1]) + 1911}-01`, Number(covered[2]) * 3) : "";
  const tenDays = releases
    .filter((r) => r > `${next}-11`.replaceAll("-", "") && r > `${from}-01`.replaceAll("-", ""))
    .toSorted()
    .map((r) => ({
      label: `${r} 發布`,
      path: `DownloadHistory?type=history&fileName=${r}`,
      settled: true,
    }));
  return [...batches, ...tenDays, CURRENT];
}

async function batchList(ctx: Context): Promise<{ seasons: string[]; releases: string[] }> {
  const { value } = await cached(ctx, "land-batches", untilNextRelease, async () => {
    const seasonPage = await requestText(ctx, { source: NAME, url: `${BASE}/DownloadSeason_ajax_list` });
    const releasePage = await requestText(ctx, { source: NAME, url: `${BASE}/DownloadHistory_ajax_list` });
    const seasons = [...seasonPage.matchAll(/value="(\d{3}S[1-4])"/g)].map((m) => m[1] as string);
    const releases = [...releasePage.matchAll(/downloadLast\('(\d{8})'\)/g)].map((m) => m[1] as string);
    if (!seasons.length) throw changed(NAME, "找不到各季檔案");
    return { seasons, releases };
  });
  return value;
}

/** The deals of one county and type in one batch. Only this part is kept, not the whole country. */
async function dealsOf(ctx: Context, batch: Batch, letter: string, type: DealType) {
  const fresh = batch.settled ? forever : untilNextRelease;
  return cached(ctx, `land-${batch.path}-${letter}-${type}`, fresh, async () => {
    const zipKey = `land-zip-${batch.path}`;
    const kept = ctx.refresh ? null : await ctx.cache.get(zipKey);
    let zip = kept && fresh(kept.storedAt, ctx.now()) ? kept.body : null;
    if (!zip) {
      ctx.progress(`下載實價登錄 ${batch.label}…`);
      zip = await request(ctx, {
        source: NAME,
        url: `${BASE}/${batch.path}`,
        timeoutMs: 60_000,
        maxBytes: MAX_ZIP_BYTES,
      });
      await ctx.cache.put(zipKey, zip, ctx.now());
    }
    const wanted = `${letter}_lvr_land_${FILES[type]}.csv`;
    let files: Record<string, Uint8Array>;
    try {
      let size = 0;
      files = unzipSync(zip, {
        filter: (f) => {
          if (!["build_time.xml", wanted].includes(f.name.toLowerCase())) return false;
          // the output never grows past the declared size, so checking that is enough
          size += f.originalSize;
          if (size > MAX_UNZIPPED_BYTES) throw tooLarge(NAME, MAX_UNZIPPED_BYTES);
          return true;
        },
      });
    } catch (error) {
      if (error instanceof TwLifeError) throw error;
      throw changed(NAME, "壓縮檔打不開");
    }
    const byName = Object.fromEntries(
      Object.entries(files).map(([name, body]) => [name.toLowerCase(), body]),
    );
    const decode = (body?: Uint8Array) => new TextDecoder().decode(body);
    // a county without deals of this type has no file; the time file is always there
    if (!byName["build_time.xml"]) throw changed(NAME, "壓縮檔內容");
    const covers =
      /<lvr_time>(?:資料內容：)?([^<]*)/.exec(decode(byName["build_time.xml"]))?.[1]?.trim() ?? "";
    return { covers, deals: byName[wanted] ? parseDeals(decode(byName[wanted])) : [] };
  });
}

export interface RealEstateArgs {
  county: string;
  district?: string;
  type?: DealType;
  from?: string;
  to?: string;
  limit?: number;
  includeAddress?: boolean;
}

function checkMonths(ctx: Context, args: RealEstateArgs): { from: string; to: string } | null {
  if (!args.from && !args.to) return null;
  const thisMonth = taipeiDate(ctx.now()).slice(0, 7);
  const from = args.from ?? (args.to as string);
  const to = args.to ?? thisMonth;
  for (const month of [from, to]) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      throw invalid(`月份「${month}」不對`, "請寫成 YYYY-MM，例如 2026-09");
    }
  }
  if (from > to) throw invalid(`開始月份 ${from} 比結束月份 ${to} 晚`);
  if (from > thisMonth) throw invalid(`${from} 還沒到`);
  if (addMonths(from, MAX_MONTHS) <= to) {
    throw invalid(`一次最多查 ${MAX_MONTHS} 個月`, "每一季的檔案約 17 MB，請分段查詢");
  }
  return { from, to };
}

export async function realestateSearch(ctx: Context, args: RealEstateArgs): Promise<ToolResult<RealEstate>> {
  const name = county(args.county);
  const letter = COUNTIES[name] as string;
  const type = args.type ?? "sale";
  const months = checkMonths(ctx, args);
  let batches = [CURRENT];
  if (months) {
    const { seasons, releases } = await batchList(ctx);
    batches = chooseBatches(months.from, months.to, seasons, releases);
    if (!batches.length) throw notFound("官方沒有提供這段期間的批次資料", `最早到 ${seasons.at(-1)}`);
  }
  const all = new Map<string, StoredDeal>();
  const covers: string[] = [];
  let fetchedAt = "";
  let fromCache = true;
  // one at a time, oldest first: a later file corrects an earlier one
  for (const batch of batches) {
    const part = await dealsOf(ctx, batch, letter, type);
    covers.push(part.value.covers);
    fromCache &&= part.fromCache;
    if (part.fetchedAt > fetchedAt) fetchedAt = part.fetchedAt;
    for (const [i, deal] of part.value.deals.entries()) all.set(deal.id || `${batch.path}#${i}`, deal);
  }
  let deals = [...all.values()];
  if (months)
    deals = deals.filter((d) => d.date.slice(0, 7) >= months.from && d.date.slice(0, 7) <= months.to);
  const district = args.district ? normalizePlace(args.district) : null;
  if (district) {
    const districts = [...new Set(deals.map((d) => d.district))].sort();
    deals = deals.filter((d) => normalizePlace(d.district) === district);
    if (!deals.length) {
      throw notFound(
        `${name}${args.district} 在這段期間沒有資料`,
        `有資料的行政區：${districts.join("、") || "無"}`,
      );
    }
  }
  if (!deals.length) throw notFound(`${name} 在這段期間沒有資料`, "用 --from 往前查，或換一種交易類型");
  deals.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  const buildings = deals.filter((d) => /建物|房屋/.test(d.target) && !d.cancelled);
  const units = buildings.flatMap((d) => d.unitPerPingTwd ?? []);
  const notes = [
    "申報制：成交後才申報登錄，最近一兩個月的資料還不完整",
    "中位數只計算含建物的交易，不含單獨的土地、車位與已解約的預售案；沒有排除親友等特殊交易",
    `單價由元／平方公尺乘以 ${PING} 換算成元／坪`,
  ];
  if (type === "rent") notes.push("總額是申報的租金總額，單位以申報為準，通常是月租");
  if (!months) notes.push("只查了最新一期（約十天）的資料；要看一段期間請指定開始與結束月份");
  if (args.includeAddress) notes.push("門牌是官方去識別化後的區段；使用時仍須遵守個人資料保護法");
  const strip = ({ id: _, address, ...deal }: StoredDeal): Deal =>
    args.includeAddress ? { ...deal, address } : deal;
  return {
    ok: true,
    data: {
      county: name,
      district,
      type,
      from: months?.from ?? null,
      to: months?.to ?? null,
      batches: batches.map((b) => b.label),
      count: deals.length,
      stats: {
        count: buildings.length,
        medianTotalTwd: median(buildings.map((d) => d.totalTwd)),
        medianUnitPerPingTwd: median(units),
      },
      deals: deals.slice(0, args.limit ?? 20).map(strip),
    },
    source: SOURCE,
    dataTime: covers.at(-1) || null,
    fetchedAt,
    fromCache,
    notes,
  };
}
