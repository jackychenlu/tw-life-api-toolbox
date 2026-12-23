import { readdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { cached, FileCache, within } from "../src/core/cache.js";
import { cacheDir } from "../src/core/config.js";
import { parseCsv } from "../src/core/csv.js";
import { addDays, addMonths, checkDate, fromRoc, taipeiDate, taipeiTime } from "../src/core/dates.js";
import { TwLifeError } from "../src/core/errors.js";
import { request, requestText } from "../src/core/http.js";
import { COUNTIES, county } from "../src/core/places.js";
import { redact } from "../src/core/redact.js";
import { describe as explain } from "../src/core/report.js";
import { fake, status } from "./helpers.js";

describe("dates", () => {
  test("ROC years", () => {
    expect(fromRoc("1151221")).toBe("2026-12-21");
    expect(fromRoc("0750218")).toBe("1986-02-18");
    expect(fromRoc("1150230")).toBeNull();
    expect(fromRoc("")).toBeNull();
  });
  test("Taiwan time", () => {
    const late = new Date("2026-12-31T16:30:00Z");
    expect([taipeiDate(late), taipeiTime(late)]).toEqual(["2027-01-01", "00:30"]);
  });
  test("adding", () => {
    expect(addDays("2026-12-28", 6)).toBe("2027-01-03");
    expect([addMonths("2026-11", 3), addMonths("2026-01", -1)]).toEqual(["2027-02", "2025-12"]);
  });
  test("dates that do not exist are refused", () => {
    expect(() => checkDate("2026-02-29")).toThrow("不對");
    expect(checkDate("2028-02-29")).toBe("2028-02-29");
  });
});

describe("counties", () => {
  test.each([
    ["台北", "臺北市"],
    ["臺北市", "臺北市"],
    [" 台 北 市 ", "臺北市"],
    ["新北", "新北市"],
    ["花蓮縣", "花蓮縣"],
    ["新竹縣", "新竹縣"],
    ["馬祖", "連江縣"],
  ])("%s", (input, name) => expect(county(input)).toBe(name));
  test("two places with one name are asked back", () => {
    expect(() => county("新竹")).toThrow("有兩個：新竹市、新竹縣");
  });
  test.each(["東京", "桃園縣", "", "市", "constructor"])("%s is not one", (input) => {
    expect(() => county(input)).toThrow("找不到縣市");
  });
  test("there are 22", () => {
    expect(new Set(Object.values(COUNTIES)).size).toBe(22);
  });
});

describe("redact", () => {
  test.each([
    ["https://x/y?Authorization=CWA-ABC&format=JSON", "https://x/y?Authorization=***&format=JSON"],
    ["Bearer abc.def-ghi", "Bearer ***"],
    ["client_id=me&client_secret=s3cret", "client_id=***&client_secret=***"],
    ['{"access_token":"abc"}', '{"access_token":"***"}'],
    ["key CWA-12345678-ABCD", "key ***"],
  ])("%s", (text, clean) => expect(redact(text)).toBe(clean));
  test("known values are hidden anywhere, also when encoded", () => {
    expect(redact("a k/1 b k%2F1", ["k/1", undefined, ""])).toBe("a *** b ***");
  });
  test("unexpected errors are cleaned too", () => {
    expect(explain(new Error("boom my-key"), { CWA_API_KEY: "my-key" })).not.toContain("my-key");
  });
});

test("CSV with quotes, commas and line breaks", () => {
  expect(parseCsv('\uFEFFa,"b,1","c""q"\r\n"x\ny",,z')).toEqual([
    ["a", "b,1", 'c"q'],
    ["x\ny", "", "z"],
  ]);
});

describe("requests", () => {
  const get = (ctx: Parameters<typeof requestText>[0], onUnauthorized?: string) =>
    requestText(ctx, { source: "來源", url: "https://example.test/?Authorization=secret", onUnauthorized });

  test("network failures and 5xx are tried twice more", async () => {
    const f = fake((_, n) => (n === 1 ? new TypeError("down") : n === 2 ? status(503) : "ok"));
    expect(await get(f.ctx)).toBe("ok");
    expect(f.waits).toEqual([500, 1500]);
  });
  test("then it gives up", async () => {
    const f = fake(() => new DOMException("slow", "TimeoutError"));
    await expect(get(f.ctx)).rejects.toMatchObject({ code: "SOURCE_UNAVAILABLE", hint: "請稍後再試" });
    expect(f.calls).toHaveLength(3);
  });
  test.each([
    [429, "RATE_LIMITED"],
    [404, "NOT_FOUND"],
    [418, "SOURCE_UNAVAILABLE"],
    [403, "SOURCE_UNAVAILABLE"],
  ])("%i is final", async (code, name) => {
    const f = fake(() => status(code));
    await expect(get(f.ctx)).rejects.toMatchObject({ code: name });
    expect(f.calls).toHaveLength(1);
  });
  test("a refused key says where to get one, never the key", async () => {
    const error = await get(fake(() => status(401)).ctx, "去申請").catch((e) => e);
    expect(error).toMatchObject({ code: "INVALID_API_KEY", hint: "去申請" });
    expect(JSON.stringify(error) + error.message).not.toContain("secret");
  });
});

describe("size limit", () => {
  const get = (ctx: Parameters<typeof request>[0], maxBytes: number) =>
    request(ctx, { source: "來源", url: "https://example.test/", maxBytes });

  test("up to the limit", async () => {
    expect(await get(fake(() => "1234").ctx, 4)).toEqual(new TextEncoder().encode("1234"));
    expect(await get(fake(() => "").ctx, 4)).toHaveLength(0);
  });
  test("an endless answer is cut off, and not asked for again", async () => {
    let sent = 0;
    let closed = false;
    const endless = new ReadableStream({
      pull(controller) {
        sent += 1000;
        controller.enqueue(new Uint8Array(1000));
      },
      cancel() {
        closed = true;
      },
    });
    const f = fake(() => new Response(endless));
    const error = await get(f.ctx, 5000).catch((e) => e);
    expect(error).toBeInstanceOf(TwLifeError);
    expect(error).toMatchObject({ code: "SOURCE_UNAVAILABLE" });
    expect(closed).toBe(true);
    expect(sent).toBeLessThan(10_000);
    expect(f.calls).toHaveLength(1);
  });
});

describe("cache", () => {
  const load = (n: number) => async () => ({ n });

  test("fresh, expired, refreshed", async () => {
    const f = fake(() => undefined);
    expect(await cached(f.ctx, "k", within(1), load(1))).toMatchObject({ value: { n: 1 }, fromCache: false });
    f.setTime("2026-12-23T04:59:00Z");
    expect(await cached(f.ctx, "k", within(1), load(2))).toEqual({
      value: { n: 1 },
      fromCache: true,
      fetchedAt: "2026-12-23T04:00:00.000Z",
    });
    expect(await cached({ ...f.ctx, refresh: true }, "k", within(1), load(3))).toMatchObject({
      value: { n: 3 },
    });
    f.setTime("2026-12-23T06:00:00Z");
    expect(await cached(f.ctx, "k", within(1), load(4))).toMatchObject({ value: { n: 4 }, fromCache: false });
  });
  test("a broken file is a miss", async () => {
    const f = fake(() => undefined);
    await cached(f.ctx, "k", within(1), load(1));
    for (const text of ["", "garbage", "2026-12-23T04:00:00.000Z\n{broken"]) {
      const [file] = readdirSync(f.dir);
      writeFileSync(join(f.dir, file as string), text);
      expect(await cached(f.ctx, "k", within(1), load(2))).toMatchObject({
        value: { n: 2 },
        fromCache: false,
      });
    }
  });
  test("a folder that cannot be written does not stop the answer", async () => {
    const f = fake(() => undefined, { cache: new FileCache("/dev/null/nowhere") });
    expect(await cached(f.ctx, "k", within(1), load(1))).toMatchObject({ value: { n: 1 } });
  });
  test("size and pruning", async () => {
    const f = fake(() => undefined);
    const { cache } = f.ctx;
    expect(await new FileCache(join(f.dir, "none")).size()).toEqual({ files: 0, bytes: 0 });
    for (const key of ["land-zip-Download?x=1", "fuel", "invoice-2020-01", "invoice-feed"]) {
      await cache.put(key, "12345", new Date("2026-01-01T00:00:00Z"));
    }
    const old = new Date("2026-01-01T00:00:00Z");
    for (const name of readdirSync(f.dir)) {
      if (!name.startsWith("fuel")) utimesSync(join(f.dir, name), old, old);
    }
    writeFileSync(join(f.dir, "mine.txt"), "not from this program");
    utimesSync(join(f.dir, "mine.txt"), old, old);

    expect(await cache.size()).toEqual({ files: 4, bytes: 4 * 30 });
    expect(await cache.prune(new Date("2026-02-01T00:00:00Z"))).toEqual({ files: 2, bytes: 60 });
    expect(
      readdirSync(f.dir)
        .map((n) => n.replace(/-[0-9a-f]{12}$/, ""))
        .sort(),
    ).toEqual(["fuel", "invoice-2020-01", "mine.txt"]);
  });
  test("where it is", () => {
    expect(cacheDir({ TW_LIFE_CACHE_DIR: "/x" })).toBe("/x");
    if (process.platform !== "win32") {
      expect(cacheDir({ XDG_CACHE_HOME: "/y" })).toBe("/y/tw-life-api-toolbox");
    }
  });
});
