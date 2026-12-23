import { describe, expect, test } from "vitest";
import { fuelPrices, parseFuel } from "../src/modules/fuel.js";
import { fxRate, parseFx } from "../src/modules/fx.js";
import { fake, fixture } from "./helpers.js";

const fuel = () => fixture("fuel.json").toString();
const fx = () => fixture("fx.json");

describe("fuel", () => {
  test("the official prices", () => {
    expect(parseFuel(fuel())).toEqual({
      effectiveFrom: "2026-12-21",
      prices: { gasoline92: 31.2, gasoline95: 32.7, gasoline98: 34.7, superDiesel: 29.9 },
    });
  });
  test("the change is only told when last week is known", async () => {
    const lastWeek = fuel().replaceAll("1151221", "1151214").replaceAll("32.7", "32.4");
    const f = fake((_, n) => (n === 1 ? lastWeek : fuel()));
    f.setTime("2026-12-16T04:00:00Z");
    const first = await fuelPrices(f.ctx);
    expect(first.data).toMatchObject({ effectiveUntil: "2026-12-20", changeFromLastWeek: null });
    expect(first.notes?.join()).toContain("沒有上週價格");
    f.setTime("2026-12-23T04:00:00Z");
    const second = await fuelPrices(f.ctx);
    expect(second.data.changeFromLastWeek).toEqual({
      gasoline92: 0,
      gasoline95: 0.3,
      gasoline98: 0,
      superDiesel: 0,
    });
    expect((await fuelPrices(f.ctx)).fromCache).toBe(true);
  });
  test.each([
    ["not JSON", "<html>"],
    ["a missing product", fuel().replace("92無鉛汽油", "91無鉛汽油")],
    ["another unit", fuel().replace("元/ 公升", "元/ 加侖")],
    ["no price", fuel().replace("34.7", "0")],
  ])("%s", (_, text) => {
    expect(() => parseFuel(text)).toThrow(expect.objectContaining({ code: "SOURCE_CHANGED" }));
  });
});

describe("exchange rate", () => {
  test("latest", async () => {
    const got = await fxRate(fake(fx).ctx);
    expect(got.data).toEqual({ currency: "USD", rate: 33.12, date: "2026-12-22" });
    expect(got.notes).toEqual(["銀行間收盤匯率，非銀行牌告、非即時報價"]);
  });
  test("a holiday gives the day before and says so", async () => {
    const got = await fxRate(fake(fx).ctx, { date: "2026-12-20" });
    expect(got.data).toMatchObject({ rate: 33.105, date: "2026-12-18" });
    expect(got.notes?.[0]).toContain("2026-12-20 沒有資料");
  });
  test("an old day needs no new file, a recent one does", async () => {
    const f = fake(fx);
    await fxRate(f.ctx);
    f.setTime("2026-12-30T04:00:00Z");
    expect((await fxRate(f.ctx, { date: "2008-01-02" })).data.rate).toBe(32.443);
    expect(f.calls).toHaveLength(1);
    await fxRate(f.ctx, { date: "2026-12-22" });
    expect(f.calls).toHaveLength(2);
  });
  test.each([
    [{ currency: "EUR" }, "INVALID_ARGUMENT"],
    [{ date: "2026-13-01" }, "INVALID_ARGUMENT"],
    [{ date: "2026-12-24" }, "INVALID_ARGUMENT"],
    [{ date: "2007-01-01" }, "NOT_FOUND"],
  ])("%j", async (args, code) => {
    await expect(fxRate(fake(fx).ctx, args)).rejects.toMatchObject({ code });
  });
  test.each(["[]", "{}", '[{"日期":"20260101","NTD_USD":"-"}]', '[{"日期":"2026","NTD_USD":"30"}]'])(
    "%s is a changed source",
    (text) => expect(() => parseFx(text)).toThrow(expect.objectContaining({ code: "SOURCE_CHANGED" })),
  );
});
