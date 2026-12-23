import { z } from "zod";
import { cached, within } from "../core/cache.js";
import { requireKey } from "../core/config.js";
import type { Context } from "../core/context.js";
import { checkDate, taipeiDate, taipeiTime } from "../core/dates.js";
import { changed, invalid, notFound, TwLifeError } from "../core/errors.js";
import { request, requestText } from "../core/http.js";
import { normalizePlace } from "../core/places.js";
import { openData, type ToolResult } from "../core/result.js";

const BASE = "https://tdx.transportdata.tw/api/basic/v2/Rail";
const TOKEN_URL = "https://tdx.transportdata.tw/auth/realms/TDXConnect/protocol/openid-connect/token";
const NAME = "TDX 運輸資料";
const HOW_TO =
  "到 https://tdx.transportdata.tw 註冊，在「會員中心 → 資料服務 → API 金鑰」取得，再設成環境變數 TDX_CLIENT_ID 與 TDX_CLIENT_SECRET";

type System = "TRA" | "THSR";
const SYSTEMS = { TRA: "臺鐵", THSR: "高鐵" } as const;

export interface Train {
  trainNo: string;
  /** 臺鐵 only */
  trainType?: string;
  departure: string;
  arrival: string;
  minutes: number;
  /** headed for this last station */
  terminus: string;
  suspended?: true;
}
export interface Fare {
  ticket: string;
  priceTwd: number;
}
export interface Timetable {
  system: string;
  from: string;
  to: string;
  date: string;
  /** trains leaving earlier than this are left out */
  after: string | null;
  trains: Train[];
  /** trains that matched before the limit */
  total: number;
  fares?: Fare[];
}

const Name = z.object({ Zh_tw: z.string() });
const Stations = z.array(z.object({ StationID: z.string(), StationName: Name })).min(1);
const Trains = z.array(
  z.object({
    DailyTrainInfo: z.object({
      TrainNo: z.string(),
      TrainTypeName: Name.optional(),
      EndingStationName: Name.optional(),
      SuspendedFlag: z.number().optional(),
    }),
    OriginStopTime: z.object({ DepartureTime: z.string(), SuspendedFlag: z.number().optional() }),
    DestinationStopTime: z.object({ ArrivalTime: z.string(), SuspendedFlag: z.number().optional() }),
  }),
);
const TraFares = z.array(
  z.object({ Fares: z.array(z.object({ TicketType: z.string(), Price: z.number() })) }),
);
const ThsrFares = z.array(
  z.object({
    Fares: z.array(
      z.object({ TicketType: z.number(), FareClass: z.number(), CabinClass: z.number(), Price: z.number() }),
    ),
  }),
);

function read<T>(schema: z.ZodType<T>, text: string, what: string): T {
  try {
    return schema.parse(JSON.parse(text));
  } catch {
    throw changed(NAME, what);
  }
}

const clock = (text: string): string => {
  const match = /^(\d{2}:\d{2})(:\d{2})?$/.exec(text);
  if (!match?.[1]) throw changed(NAME, "時間");
  return match[1];
};
const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

export function parseTrains(text: string): Train[] {
  return read(Trains, text, "時刻表")
    .map((row): Train => {
      const departure = clock(row.OriginStopTime.DepartureTime);
      const arrival = clock(row.DestinationStopTime.ArrivalTime);
      const { TrainNo, TrainTypeName, EndingStationName, SuspendedFlag } = row.DailyTrainInfo;
      // 2 is a train that skips part of its route: only the two stops asked about matter
      const suspended =
        SuspendedFlag === 1 || !!row.OriginStopTime.SuspendedFlag || !!row.DestinationStopTime.SuspendedFlag;
      return {
        trainNo: TrainNo,
        ...(TrainTypeName && { trainType: TrainTypeName.Zh_tw }),
        departure,
        arrival,
        minutes: (minutesOf(arrival) - minutesOf(departure) + 1440) % 1440,
        terminus: EndingStationName?.Zh_tw ?? "",
        ...(suspended && { suspended: true }),
      };
    })
    .sort((a, b) => a.departure.localeCompare(b.departure));
}

export function parseFares(system: System, text: string): Fare[] {
  if (system === "TRA") {
    const rows = read(TraFares, text, "票價").flatMap((r) => r.Fares);
    return rows.map((f) => ({ ticket: f.TicketType, priceTwd: f.Price }));
  }
  // one-way adult tickets by carriage; the other combinations are discounts with their own rules
  const cabins: Record<number, string> = { 1: "標準座", 2: "商務座", 3: "自由座" };
  return read(ThsrFares, text, "票價")
    .flatMap((r) => r.Fares)
    .filter((f) => f.TicketType === 1 && f.FareClass === 1 && cabins[f.CabinClass])
    .map((f) => ({ ticket: `全票 ${cabins[f.CabinClass]}`, priceTwd: f.Price }));
}

type Token = { value: string; expires: number };
/** one token a set of keys, shared by requests that ask at the same time */
const tokens = new WeakMap<object, Map<string, Promise<Token>>>();

async function token(ctx: Context): Promise<string> {
  const id = requireKey(ctx.env, "TDX_CLIENT_ID", "臺鐵與高鐵時刻表", HOW_TO);
  const secret = requireKey(ctx.env, "TDX_CLIENT_SECRET", "臺鐵與高鐵時刻表", HOW_TO);
  const mine = tokens.get(ctx.cache) ?? new Map<string, Promise<Token>>();
  tokens.set(ctx.cache, mine);
  const held = mine.get(id);
  if (held) {
    const current = await held.catch(() => null);
    if (current && current.expires - 60_000 > ctx.now().getTime()) return current.value;
    // someone else may have started a new one while this waited
    if (mine.get(id) === held) mine.delete(id);
    else return token(ctx);
  }
  const fresh = (async () => {
    const body = await request(ctx, {
      source: NAME,
      url: TOKEN_URL,
      form: { grant_type: "client_credentials", client_id: id, client_secret: secret },
      onUnauthorized: HOW_TO,
    });
    const schema = z.object({ access_token: z.string().min(1), expires_in: z.number().positive() });
    const answer = read(schema, new TextDecoder().decode(body), "登入回應");
    return { value: answer.access_token, expires: ctx.now().getTime() + answer.expires_in * 1000 };
  })();
  mine.set(id, fresh);
  return (await fresh).value;
}

async function tdx(ctx: Context, path: string): Promise<string> {
  const url = `${BASE}/${path}?%24format=JSON`;
  const headers = { Authorization: `Bearer ${await token(ctx)}` };
  return requestText(ctx, { source: NAME, url, headers, onUnauthorized: HOW_TO });
}

interface Station {
  id: string;
  name: string;
}

const bare = (text: string) => normalizePlace(text).replace(/(火車站|車站|高鐵站|站)$/, "");

export function findStation(input: string, stations: Station[], system: System): Station {
  const wanted = bare(input);
  const exact = stations.find((s) => normalizePlace(s.name) === wanted);
  if (exact) return exact;
  const close = wanted ? stations.filter((s) => normalizePlace(s.name).includes(wanted)) : [];
  if (close.length) {
    const names = close.slice(0, 10).map((s) => s.name);
    throw invalid(`沒有叫「${input}」的${SYSTEMS[system]}車站`, `是不是：${names.join("、")}`);
  }
  const all = system === "THSR" ? `，可用：${stations.map((s) => s.name).join("、")}` : "";
  throw invalid(`找不到${SYSTEMS[system]}車站「${input}」`, `請確認站名${all}`);
}

export interface TimetableArgs {
  from: string;
  to: string;
  date?: string;
  time?: string;
  limit?: number;
}

async function timetable(ctx: Context, system: System, args: TimetableArgs): Promise<ToolResult<Timetable>> {
  const today = taipeiDate(ctx.now());
  const date = args.date ? checkDate(args.date) : today;
  if (args.time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(args.time)) {
    throw invalid(`時間「${args.time}」不對`, "請寫成 24 小時制的 HH:MM，例如 08:30");
  }
  const after = args.time ?? (date === today ? taipeiTime(ctx.now()) : null);
  // asked for before any request, so a missing key is reported first
  requireKey(ctx.env, "TDX_CLIENT_ID", "臺鐵與高鐵時刻表", HOW_TO);
  requireKey(ctx.env, "TDX_CLIENT_SECRET", "臺鐵與高鐵時刻表", HOW_TO);
  const stations = await cached(ctx, `stations-${system}`, within(7 * 24), async () =>
    read(Stations, await tdx(ctx, `${system}/Station`), "車站").map((s) => ({
      id: s.StationID,
      name: s.StationName.Zh_tw,
    })),
  );
  const from = findStation(args.from, stations.value, system);
  const to = findStation(args.to, stations.value, system);
  if (from.id === to.id) throw invalid("起站和訖站是同一站");
  const pair = `${encodeURIComponent(from.id)}/to/${encodeURIComponent(to.id)}`;
  const notes = ["時刻表以台鐵／高鐵官方公告為準，本工具不提供訂票"];
  const fetched = await cached(ctx, `trains-${system}-${from.id}-${to.id}-${date}`, within(24), async () => {
    const trains = parseTrains(await tdx(ctx, `${system}/DailyTimetable/OD/${pair}/${date}`));
    if (!trains.length) {
      throw notFound(
        `${date} 查不到 ${from.name} 到 ${to.name} 的班次`,
        "可能沒有直達車，或日期超出官方提供的範圍",
      );
    }
    return trains;
  });
  let fares: Fare[] | undefined;
  try {
    const got = await cached(ctx, `fares-${system}-${from.id}-${to.id}`, within(24), async () =>
      parseFares(system, await tdx(ctx, `${system}/ODFare/${pair}`)),
    );
    if (got.value.length) fares = got.value;
  } catch (e) {
    // the timetable is still whole without fares
    if (!(e instanceof TwLifeError)) throw e;
  }
  if (!fares) notes.push("這次沒有取得票價");
  const matching = fetched.value.filter((t) => !after || t.departure >= after);
  if (!matching.length) notes.push(`${after} 之後已經沒有班次`);
  return {
    ok: true,
    data: {
      system: SYSTEMS[system],
      from: from.name,
      to: to.name,
      date,
      after,
      trains: matching.slice(0, args.limit ?? 10),
      total: matching.length,
      ...(fares && { fares }),
    },
    source: openData(
      "交通部 TDX 運輸資料流通服務平臺",
      `${SYSTEMS[system]}指定日期、起迄站間時刻表`,
      "https://tdx.transportdata.tw",
    ),
    dataTime: date,
    fetchedAt: fetched.fetchedAt,
    fromCache: fetched.fromCache,
    notes,
  };
}

export const traTimetable = (ctx: Context, args: TimetableArgs) => timetable(ctx, "TRA", args);
export const thsrTimetable = (ctx: Context, args: TimetableArgs) => timetable(ctx, "THSR", args);
