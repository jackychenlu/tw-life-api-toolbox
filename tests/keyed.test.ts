import { describe, expect, test } from "vitest";
import { findStation, parseFares, thsrTimetable, traTimetable } from "../src/modules/transit.js";
import { parseForecast, weatherForecast } from "../src/modules/weather.js";
import { fake, fixture, status } from "./helpers.js";

describe("weather", () => {
  const env = { CWA_API_KEY: "CWA-TEST" };
  const answer = () => fixture("weather.json");

  test("forecast", async () => {
    const f = fake(answer, { env });
    const got = await weatherForecast(f.ctx, { county: "台北" });
    expect(got.data.slots).toHaveLength(3);
    expect(got.data.slots[1]).toEqual({
      start: "2026-12-23T18:00:00+08:00",
      end: "2026-12-24T06:00:00+08:00",
      weather: "陰短暫雨",
      rainChancePercent: 60,
      minTempC: 15,
      maxTempC: 17,
      comfort: "稍有寒意",
    });
    const url = new URL(f.calls[0]?.url ?? "");
    expect(url.pathname).toBe("/api/v1/rest/datastore/F-C0032-001");
    expect(url.searchParams.get("locationName")).toBe("臺北市");
    expect(JSON.stringify(got)).not.toContain("CWA-TEST");
  });
  test("no key: nothing is asked", async () => {
    const f = fake(answer);
    await expect(weatherForecast(f.ctx, { county: "台北" })).rejects.toMatchObject({
      code: "MISSING_API_KEY",
      message: expect.stringContaining("CWA_API_KEY"),
      hint: expect.stringContaining("https://opendata.cwa.gov.tw"),
    });
    expect(f.calls).toHaveLength(0);
  });
  test("wrong key", async () => {
    const f = fake(() => status(401), { env });
    await expect(weatherForecast(f.ctx, { county: "台北" })).rejects.toMatchObject({
      code: "INVALID_API_KEY",
    });
  });
  test.each([
    ["not JSON", "<html>", "臺北市"],
    ["another county", answer().toString(), "高雄市"],
    ["no rain chance", answer().toString().replace('"PoP"', '"Rain"'), "臺北市"],
    [
      "blank rain chance",
      answer().toString().replace('"parameterName": "20"', '"parameterName": " "'),
      "臺北市",
    ],
  ])("%s", (_, text, name) => {
    expect(() => parseForecast(text, name)).toThrow(expect.objectContaining({ code: "SOURCE_CHANGED" }));
  });
});

describe("trains", () => {
  const env = { TDX_CLIENT_ID: "my-id", TDX_CLIENT_SECRET: "my-secret" };
  const tdx = (url: string) => {
    if (url.includes("openid-connect/token")) return '{"access_token":"T0KEN","expires_in":86400}';
    const system = url.includes("/THSR/") ? "thsr" : "tra";
    if (url.includes("/Station?")) return fixture(`tdx_${system}_stations.json`);
    if (url.includes("/DailyTimetable/")) return fixture(`tdx_${system}_trains.json`);
    if (url.includes("/ODFare/")) return fixture(`tdx_${system}_fares.json`);
    return undefined;
  };

  test("from now on, in order, with fares", async () => {
    const f = fake(tdx, { env });
    const got = await traTimetable(f.ctx, { from: "台北", to: "臺中車站" });
    expect(got.data).toMatchObject({
      system: "臺鐵",
      from: "臺北",
      to: "臺中",
      date: "2026-12-23",
      after: "12:00",
      total: 4,
    });
    expect(got.data.trains[0]).toEqual({
      trainNo: "123",
      trainType: "自強(3000)",
      departure: "13:00",
      arrival: "15:10",
      minutes: 130,
      terminus: "潮州",
    });
    expect(got.data.trains.map((t) => [t.trainNo, t.minutes, t.suspended])).toEqual([
      ["123", 130, undefined],
      ["555", 180, true],
      ["556", 180, true],
      ["999", 130, undefined],
    ]);
    expect(got.data.fares?.[0]).toEqual({ ticket: "成自", priceTwd: 375 });
    const last = f.calls.find((c) => c.url.includes("DailyTimetable"));
    expect(last?.url).toBe(
      "https://tdx.transportdata.tw/api/basic/v2/Rail/TRA/DailyTimetable/OD/1000/to/3300/2026-12-23?%24format=JSON",
    );
    expect(new Headers(last?.init?.headers).get("authorization")).toBe("Bearer T0KEN");
  });
  test("another day starts from the first train", async () => {
    const got = await traTimetable(fake(tdx, { env }).ctx, {
      from: "臺北",
      to: "臺中",
      date: "2026-12-25",
      limit: 2,
    });
    expect(got.data).toMatchObject({ after: null, total: 5 });
    expect(got.data.trains.map((t) => t.departure)).toEqual(["08:00", "13:00"]);
  });
  test("nothing left today is said, not an error", async () => {
    const got = await thsrTimetable(fake(tdx, { env }).ctx, { from: "台北", to: "台中", time: "23:00" });
    expect(got.data.trains).toEqual([]);
    expect(got.notes?.join()).toContain("23:00 之後已經沒有班次");
  });
  test("one token for many requests, a new one before it runs out", async () => {
    const f = fake(tdx, { env });
    const tokens = () => f.calls.filter((c) => c.url.includes("token")).length;
    await Promise.all([
      traTimetable(f.ctx, { from: "臺北", to: "臺中" }),
      thsrTimetable(f.ctx, { from: "台北", to: "台中" }),
    ]);
    expect(tokens()).toBe(1);
    const body = f.calls.find((c) => c.url.includes("token"))?.init?.body;
    expect(String(body)).toBe("grant_type=client_credentials&client_id=my-id&client_secret=my-secret");
    f.setTime("2026-12-24T03:58:00Z");
    await traTimetable(f.ctx, { from: "臺北", to: "臺中" });
    expect(tokens()).toBe(1);
    f.setTime("2026-12-24T03:59:30Z");
    await Promise.all([
      traTimetable({ ...f.ctx, refresh: true }, { from: "臺北", to: "臺中" }),
      thsrTimetable({ ...f.ctx, refresh: true }, { from: "台北", to: "台中" }),
    ]);
    expect(tokens()).toBe(2);
  });
  test("a refused key does not show it, and is asked for again next time", async () => {
    const f = fake((url, n) => (n === 1 ? status(400) : tdx(url)), { env });
    const error = await traTimetable(f.ctx, { from: "臺北", to: "臺中" }).catch((e) => e);
    expect(error).toMatchObject({ code: "INVALID_API_KEY" });
    expect(error.message + error.hint).not.toMatch(/my-(id|secret)/);
    await expect(traTimetable(f.ctx, { from: "臺北", to: "臺中" })).resolves.toMatchObject({ ok: true });
  });
  test("without fares the timetable still answers", async () => {
    const f = fake((url) => (url.includes("ODFare") ? status(404) : tdx(url)), { env });
    const got = await traTimetable(f.ctx, { from: "臺北", to: "臺中" });
    expect(got.data.fares).toBeUndefined();
    expect(got.notes).toContain("這次沒有取得票價");
  });
  test("no direct train", async () => {
    const f = fake((url) => (url.includes("DailyTimetable") ? "[]" : tdx(url)), { env });
    await expect(traTimetable(f.ctx, { from: "臺北", to: "臺中" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
  test.each([
    [{ TDX_CLIENT_SECRET: "x" }, "TDX_CLIENT_ID"],
    [{ TDX_CLIENT_ID: "x" }, "TDX_CLIENT_SECRET"],
  ])("missing key %#", async (some, name) => {
    const f = fake(tdx, { env: some });
    await expect(traTimetable(f.ctx, { from: "臺北", to: "臺中" })).rejects.toMatchObject({
      code: "MISSING_API_KEY",
      message: expect.stringContaining(name),
    });
    expect(f.calls).toHaveLength(0);
  });
  test.each([
    [{ time: "8:00" }, "時間"],
    [{ time: "25:00" }, "時間"],
    [{ date: "明天" }, "日期"],
    [{ to: "台北" }, "同一站"],
  ])("%j", async (args, text) => {
    await expect(traTimetable(fake(tdx, { env }).ctx, { from: "臺北", to: "臺中", ...args })).rejects.toThrow(
      text,
    );
  });
  test("station names", () => {
    const stations = JSON.parse(fixture("tdx_tra_stations.json").toString()).map(
      (s: { StationID: string; StationName: { Zh_tw: string } }) => ({
        id: s.StationID,
        name: s.StationName.Zh_tw,
      }),
    );
    expect(findStation("台南火車站", stations, "TRA").id).toBe("4220");
    const close = () => findStation("左營", stations, "TRA");
    expect(close).toThrow(expect.objectContaining({ hint: "是不是：新左營、左營(舊城)" }));
    expect(() => findStation("站", stations, "TRA")).toThrow("找不到");
  });
  test("high speed rail shows one-way adult fares", () => {
    expect(parseFares("THSR", fixture("tdx_thsr_fares.json").toString())).toEqual([
      { ticket: "全票 標準座", priceTwd: 700 },
      { ticket: "全票 商務座", priceTwd: 1250 },
      { ticket: "全票 自由座", priceTwd: 675 },
    ]);
  });
});
