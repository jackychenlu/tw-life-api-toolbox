import { strToU8, zipSync } from "fflate";
import { describe, expect, test } from "vitest";
import {
  chooseBatches,
  median,
  parseDeals,
  realestateSearch,
  untilNextRelease,
} from "../src/modules/realestate.js";
import { fake, fixture } from "./helpers.js";

const csv = (name: string) => fixture(`land_${name}.csv`).toString();
const zip = (files: Record<string, string>) =>
  Buffer.from(
    zipSync(
      Object.fromEntries(
        Object.entries({ "build_time.xml": fixture("land_build_time.xml").toString(), ...files }).map(
          ([n, t]) => [n, strToU8(t)],
        ),
      ),
    ),
  );
const taipei = () => zip({ "a_lvr_land_a.csv": csv("sale"), "a_lvr_land_c.csv": csv("rent") });

describe("the files", () => {
  test("sale", () => {
    const deals = parseDeals(csv("sale"));
    expect(deals).toHaveLength(12);
    expect(deals[0]).toEqual({
      id: "TEST0001",
      district: "中正區",
      target: "房地(土地+建物)+車位",
      address: "中正區測試路1~30號",
      date: "2026-12-02",
      totalTwd: 35_100_000,
      unitPerPingTwd: 1_300_752,
      buildingType: "華廈(10層含以下有電梯)",
      buildingPing: 28.45,
      landPing: 4.82,
    });
    expect(deals[3]?.unitPerPingTwd).toBeNull();
  });
  test("rent and presale", () => {
    expect(parseDeals(csv("rent"))[1]).toMatchObject({ date: "2026-11-02", totalTwd: 23_000 });
    const called = csv("presale").trimEnd().concat("全部解約\r\n");
    expect(parseDeals(called).map((d) => d.cancelled)).toEqual([undefined, undefined, undefined, true]);
  });
  test("a record with an impossible date is left out", () => {
    expect(parseDeals(csv("sale").replace(",1151202,", ",1150230,"))).toHaveLength(11);
  });
  test.each([
    ["another heading", csv("sale").replace("總價元", "價格")],
    ["no English line", csv("sale").replace("The villages", "Villages")],
    ["a short row", `${csv("sale")}a,b\r\n`],
    ["a price in words", csv("sale").replace(",35100000,", ",三千萬,")],
  ])("%s", (_, text) => {
    expect(() => parseDeals(text)).toThrow(expect.objectContaining({ code: "SOURCE_CHANGED" }));
  });
});

test("median", () => {
  expect([median([]), median([3]), median([9, 1, 5]), median([1, 2, 10, 5])]).toEqual([null, 3, 5, 4]);
});

test("a new file is looked for on the 1st, 11th and 21st", () => {
  const fresh = (a: string, b: string) => untilNextRelease(new Date(a), new Date(b));
  expect(fresh("2026-12-12T00:00:00Z", "2026-12-20T15:00:00Z")).toBe(true);
  expect(fresh("2026-12-12T00:00:00Z", "2026-12-20T16:00:00Z")).toBe(false); // the 21st in Taiwan
  expect(fresh("2026-12-21T00:00:00Z", "2026-12-21T05:00:00Z")).toBe(true);
  expect(fresh("2026-12-21T00:00:00Z", "2026-12-21T07:00:00Z")).toBe(false);
  expect(fresh("2026-11-25T00:00:00Z", "2026-12-25T00:00:00Z")).toBe(false);
});

describe("which files hold a month", () => {
  const seasons = ["115S3", "115S2", "115S1", "114S4"];
  const releases = ["20261001", "20261011", "20261021", "20261101", "20261111", "20261201", "20261211"];
  const labels = (from: string, to: string) => chooseBatches(from, to, seasons, releases).map((b) => b.label);

  test("settled months: their season and the next", () => {
    expect(labels("2026-04", "2026-06")).toEqual(["115年第2季", "115年第3季"]);
    expect(labels("2025-12", "2026-01")).toEqual(["114年第4季", "115年第1季", "115年第2季"]);
  });
  test("recent months: what came out since the last season", () => {
    expect(labels("2026-09", "2026-09")).toEqual([
      "115年第3季",
      "20261021 發布",
      "20261101 發布",
      "20261111 發布",
      "20261201 發布",
      "20261211 發布",
      "本期",
    ]);
    expect(labels("2026-12", "2026-12")).toEqual(["20261211 發布", "本期"]);
  });
});

describe("queries", () => {
  test("the newest file, without addresses", async () => {
    const f = fake(taipei);
    const got = await realestateSearch(f.ctx, { county: "台北" });
    expect(got.data).toMatchObject({ county: "臺北市", type: "sale", count: 12, batches: ["本期"] });
    expect(got.data.stats).toEqual({ count: 8, medianTotalTwd: 20_510_000, medianUnitPerPingTwd: 949_825 });
    expect(JSON.stringify(got)).not.toMatch(/測試路|TEST0/);
    expect(got.dataTime).toContain("115年12月1日至");
    expect(got.data.deals.map((d) => d.date)).toEqual(
      got.data.deals
        .map((d) => d.date)
        .toSorted()
        .reverse(),
    );
    const again = await realestateSearch(f.ctx, { county: "臺北市", district: "大安區", limit: 1 });
    expect(again).toMatchObject({ fromCache: true, data: { count: 3, district: "大安區" } });
    expect(again.data.deals).toHaveLength(1);
    expect(f.calls).toHaveLength(1);
  });
  test("one download serves every county and type", async () => {
    const f = fake(taipei);
    await realestateSearch(f.ctx, { county: "臺北市" });
    const rent = await realestateSearch(f.ctx, { county: "臺北市", type: "rent", includeAddress: true });
    expect(rent.data.deals[0]?.address).toContain("測試路");
    await expect(realestateSearch(f.ctx, { county: "連江縣" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(f.calls).toHaveLength(1);
  });
  test("months: files are joined, a later record replaces the same one", async () => {
    const corrected = csv("sale").replace(",35100000,", ",36000000,").replaceAll("11512", "11505");
    const f = fake((url) => {
      if (url.endsWith("/DownloadSeason_ajax_list")) return '<option value="115S3"><option value="115S2">';
      if (url.endsWith("/DownloadHistory_ajax_list")) return "";
      const text = url.includes("115S3") ? corrected : csv("sale").replaceAll("11512", "11505");
      return zip({ "A_lvr_land_A.csv": text });
    });
    const got = await realestateSearch(f.ctx, { county: "臺北市", from: "2026-05", to: "2026-05" });
    expect(got.data).toMatchObject({ batches: ["115年第2季", "115年第3季"], count: 1 });
    expect(got.data.deals[0]?.totalTwd).toBe(36_000_000);
  });
  test("a file that unpacks to too much is refused before it is unpacked", async () => {
    // hard to compress, so that the declared size below is not absurd for it
    const text = Array.from({ length: 60_000 }, (_, i) => Math.sin(i).toString(36)).join("");
    const packed = zip({ "a_lvr_land_a.csv": text });
    // the size written in the zip's directory, 24 bytes into the entry
    const entry = packed.lastIndexOf(Buffer.from([0x50, 0x4b, 1, 2]));
    packed.writeUInt32LE(200_000_001, entry + 24);
    await expect(realestateSearch(fake(() => packed).ctx, { county: "臺北市" })).rejects.toMatchObject({
      code: "SOURCE_UNAVAILABLE",
      message: expect.stringContaining("200 MB"),
    });
  });
  test("a file larger than it says is not read past that size", async () => {
    const packed = zip({ "a_lvr_land_a.csv": csv("sale").repeat(200) });
    const entry = packed.lastIndexOf(Buffer.from([0x50, 0x4b, 1, 2]));
    packed.writeUInt32LE(10, entry + 24);
    await expect(realestateSearch(fake(() => packed).ctx, { county: "臺北市" })).rejects.toMatchObject({
      code: "SOURCE_CHANGED",
    });
  });
  test("a district without deals names those that have some", async () => {
    await expect(
      realestateSearch(fake(taipei).ctx, { county: "臺北市", district: "板橋區" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND", hint: expect.stringContaining("大安區") });
  });
  test.each([
    [{ from: "2026-9" }, "月份"],
    [{ from: "2026-09", to: "2026-08" }, "晚"],
    [{ from: "2027-01", to: "2027-02" }, "還沒到"],
    [{ from: "2025-11" }, "12 個月"],
    [{ to: "2020-13" }, "月份"],
  ])("%j downloads nothing", async (args, text) => {
    const f = fake(taipei);
    await expect(realestateSearch(f.ctx, { county: "臺北市", ...args })).rejects.toThrow(text);
    expect(f.calls).toHaveLength(0);
  });
  test("a page instead of an archive", async () => {
    await expect(realestateSearch(fake(() => "<html>").ctx, { county: "臺北市" })).rejects.toMatchObject({
      code: "SOURCE_CHANGED",
    });
  });
});
