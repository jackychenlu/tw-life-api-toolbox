import { describe, expect, test } from "vitest";
import {
  checkNumber,
  type InvoicePeriod,
  invoiceCheck,
  invoiceLatest,
  parseInvoiceFeed,
} from "../src/modules/invoice.js";
import { fake, fixture } from "./helpers.js";

const feed = () => fixture("invoice.xml");
const draw: InvoicePeriod = {
  period: "2026-09",
  periodLabel: "115年09-10月",
  specialPrize: "97606522",
  grandPrize: "76160702",
  firstPrizes: ["02096005", "28745017", "76740352"],
  extraSixthPrizes: ["123"],
  claimPeriod: { start: "2026-12-06", end: "2027-03-05" },
};

test("the official feed", () => {
  const periods = parseInvoiceFeed(feed().toString());
  expect(periods).toHaveLength(6);
  expect(periods[0]).toEqual({ ...draw, extraSixthPrizes: [] });
  expect(periods[5]).toMatchObject({
    period: "2025-11",
    claimPeriod: { start: "2026-02-06", end: "2026-05-05" },
  });
  expect(periods.map((p) => p.grandPrize)).toContain("00507588");
});

test("extra sixth prizes", () => {
  const xml = feed().toString().replace("76740352</p>", "76740352</p><p>增開六獎：123、045</p>");
  expect(parseInvoiceFeed(xml)[0]?.extraSixthPrizes).toEqual(["123", "045"]);
});

test.each([
  ["no items", "<rss></rss>"],
  ["a short number", feed().toString().replace("97606522", "9760652")],
  ["a missing prize", feed().toString().replace("特獎：76160702", "")],
  ["another title", feed().toString().replace("115年 09~10月", "最新一期")],
])("%s is a changed source", (_, xml) => {
  expect(() => parseInvoiceFeed(xml)).toThrow(expect.objectContaining({ code: "SOURCE_CHANGED" }));
});

test.each([
  ["97606522", "特別獎", 10_000_000],
  ["76160702", "特獎", 2_000_000],
  ["02096005", "頭獎", 200_000],
  ["12096005", "二獎", 40_000],
  ["11096005", "三獎", 10_000],
  ["11196005", "四獎", 4_000],
  ["11116005", "五獎", 1_000],
  ["11111005", "六獎", 200],
  ["11111123", "增開六獎", 200],
  ["97606523", null, null],
  ["11111702", null, null],
])("%s wins %s", (number, prizeName, amountTwd) => {
  expect(checkNumber(number, draw)).toEqual({ number, matched: prizeName !== null, prizeName, amountTwd });
});

test("only the best prize counts", () => {
  const twice = { ...draw, firstPrizes: ["99999005", "02096005"] };
  expect(checkNumber("12096005", twice).prizeName).toBe("二獎");
});

describe("queries", () => {
  test("latest, then from the cache", async () => {
    const f = fake(feed);
    const first = await invoiceLatest(f.ctx);
    expect(first).toMatchObject({ ok: true, dataTime: "2026-09", fromCache: false });
    expect(await invoiceLatest(f.ctx)).toEqual({ ...first, fromCache: true });
    expect(f.calls).toHaveLength(1);
  });
  test("a past draw stays known after it left the feed", async () => {
    const f = fake((_, n) => (n === 1 ? feed() : undefined));
    await invoiceLatest(f.ctx);
    f.setTime("2028-01-01T00:00:00Z");
    const old = await invoiceLatest(f.ctx, { period: "2025-11" });
    expect(old).toMatchObject({ data: { period: "2025-11" }, fromCache: true });
  });
  test("a draw that is not out yet", async () => {
    await expect(invoiceLatest(fake(feed).ctx, { period: "2026-11" })).rejects.toMatchObject({
      code: "NOT_FOUND",
      hint: expect.stringContaining("2025-11"),
    });
  });
  test.each(["2026-10", "115-09", "2026-9"])("period %s", async (period) => {
    await expect(invoiceLatest(fake(feed).ctx, { period })).rejects.toMatchObject({
      code: "INVALID_ARGUMENT",
    });
  });
  test("many numbers keep their order and leading zeros", async () => {
    const got = await invoiceCheck(fake(feed).ctx, { numbers: ["02096005", "00000000"] });
    expect(got.data.results.map((r) => [r.number, r.matched])).toEqual([
      ["02096005", true],
      ["00000000", false],
    ]);
  });
  test.each([[["1234567"]], [["AB12345678"]], [[]]])("%j asks nothing", async (numbers) => {
    const f = fake(feed);
    await expect(invoiceCheck(f.ctx, { numbers })).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
    expect(f.calls).toHaveLength(0);
  });
});
