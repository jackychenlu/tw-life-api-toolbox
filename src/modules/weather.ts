import { z } from "zod";
import { cached, within } from "../core/cache.js";
import { requireKey } from "../core/config.js";
import type { Context } from "../core/context.js";
import { changed } from "../core/errors.js";
import { requestText } from "../core/http.js";
import { county } from "../core/places.js";
import { openData, type ToolResult } from "../core/result.js";

const URL = "https://opendata.cwa.gov.tw/api/v1/rest/datastore/F-C0032-001";
const NAME = "中央氣象署";
const SOURCE = openData(
  "交通部中央氣象署",
  "一般天氣預報－今明36小時天氣預報",
  "https://opendata.cwa.gov.tw/dataset/forecast/F-C0032-001",
);
const HOW_TO = "到 https://opendata.cwa.gov.tw 免費註冊，登入後按「取得授權碼」，再設成環境變數 CWA_API_KEY";

export interface ForecastSlot {
  start: string;
  end: string;
  weather: string;
  rainChancePercent: number;
  minTempC: number;
  maxTempC: number;
  comfort: string;
}
export interface Forecast {
  county: string;
  slots: ForecastSlot[];
}

const Answer = z.object({
  records: z.object({
    location: z.array(
      z.object({
        locationName: z.string(),
        weatherElement: z.array(
          z.object({
            elementName: z.string(),
            time: z.array(
              z.object({
                startTime: z.string(),
                endTime: z.string(),
                parameter: z.object({ parameterName: z.string() }),
              }),
            ),
          }),
        ),
      }),
    ),
  }),
});

/** "2026-12-23 12:00:00", Taiwan time */
function isoTime(text: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})$/.exec(text);
  if (!match) throw changed(NAME, "預報時間");
  return `${match[1]}T${match[2]}+08:00`;
}

export function parseForecast(text: string, name: string): Forecast {
  let answer: z.infer<typeof Answer>;
  try {
    answer = Answer.parse(JSON.parse(text));
  } catch {
    throw changed(NAME, "讀不出欄位");
  }
  const place = answer.records.location.find((l) => l.locationName === name);
  if (!place) throw changed(NAME, `沒有${name}`);
  const at = (element: string, start: string) => {
    const slot = place.weatherElement
      .find((e) => e.elementName === element)
      ?.time.find((t) => t.startTime === start);
    if (!slot) throw changed(NAME, `缺少 ${element}`);
    return slot;
  };
  const number = (element: string, start: string) => {
    const text = at(element, start).parameter.parameterName;
    if (!/^-?\d+(\.\d+)?$/.test(text)) throw changed(NAME, `${element} 不是數字`);
    return Number(text);
  };
  const starts = place.weatherElement.find((e) => e.elementName === "Wx")?.time.map((t) => t.startTime) ?? [];
  if (!starts.length) throw changed(NAME, "沒有預報時段");
  const slots = starts.map((start) => {
    const wx = at("Wx", start);
    return {
      start: isoTime(start),
      end: isoTime(wx.endTime),
      weather: wx.parameter.parameterName,
      rainChancePercent: number("PoP", start),
      minTempC: number("MinT", start),
      maxTempC: number("MaxT", start),
      comfort: at("CI", start).parameter.parameterName,
    };
  });
  return { county: name, slots };
}

export async function weatherForecast(ctx: Context, args: { county: string }): Promise<ToolResult<Forecast>> {
  const name = county(args.county);
  const key = requireKey(ctx.env, "CWA_API_KEY", "天氣預報", HOW_TO);
  const fetched = await cached(ctx, `weather-${name}`, within(1), async () => {
    const query = new URLSearchParams({ Authorization: key, format: "JSON", locationName: name });
    const text = await requestText(ctx, { source: NAME, url: `${URL}?${query}`, onUnauthorized: HOW_TO });
    return parseForecast(text, name);
  });
  const { slots } = fetched.value;
  return {
    ok: true,
    data: fetched.value,
    source: SOURCE,
    dataTime: `${slots[0]?.start}/${slots.at(-1)?.end}`,
    fetchedAt: fetched.fetchedAt,
    fromCache: fetched.fromCache,
    notes: ["縣市層級的預報，dataTime 是預報涵蓋的時段；劇烈天氣請以氣象署即時特報為準"],
  };
}
