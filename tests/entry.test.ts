import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { describe, expect, test } from "vitest";
import { main } from "../src/cli.js";
import type { Context } from "../src/core/context.js";
import { createServer } from "../src/mcp.js";
import { fake, fixture } from "./helpers.js";

const answer = (url: string) => {
  if (url.includes("invoice.xml")) return fixture("invoice.xml");
  if (url.includes("MainProdListPrice")) return fixture("fuel.json");
  if (url.includes("FTDOpenData_Day")) return fixture("fx.json");
  return undefined;
};

async function run(line: string, ctx: Context = fake(answer).ctx) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(line.split(" "), ctx, { out: (s) => out.push(s), err: (s) => err.push(s) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

describe("command line", () => {
  test("text ends with the source", async () => {
    const got = await run("invoice check 02096005 00000000 --period 2026-09");
    expect(got).toMatchObject({ code: 0, err: "" });
    expect(got.out).toContain("02096005  中 頭獎，NT$200,000");
    expect(got.out).toContain("00000000  沒中");
    expect(got.out.split("\n").at(-1)).toMatch(/^資料來源：財政部.*資料時間 2026-09$/);
  });
  test("--json and --no-cache", async () => {
    const f = fake(answer);
    expect(JSON.parse((await run("fx --json", f.ctx)).out)).toMatchObject({ ok: true, fromCache: false });
    expect(JSON.parse((await run("fx usd --json", f.ctx)).out)).toMatchObject({ fromCache: true });
    expect(JSON.parse((await run("fx --json --no-cache", f.ctx)).out)).toMatchObject({ fromCache: false });
    expect(f.calls).toHaveLength(2);
  });
  test("fuel", async () => {
    expect((await run("fuel")).out).toContain("95 無鉛 32.7 元／公升");
  });
  test.each([
    ["fx EUR", 1, "INVALID_ARGUMENT"],
    ["weather 臺北", 1, "MISSING_API_KEY"],
    ["tra 臺北 臺中 --limit 0", 1, "limit"],
    ["realestate 臺北 --type house", 1, "type"],
    ["tra 臺北 臺中 --limit many", 2, "要是正整數"],
    ["nothing", 2, "unknown command"],
  ])("%s", async (line, code, text) => {
    const got = await run(line);
    expect(got).toMatchObject({ code, out: "" });
    expect(got.err).toContain(text);
  });
  test("cache", async () => {
    const f = fake(answer);
    await run("fuel", f.ctx);
    expect((await run("cache", f.ctx)).out).toMatch(/^\/.*\n2 個檔案、0\.0 MB$/);
    expect((await run("cache prune", f.ctx)).out).toContain("已刪除 0 個檔案");
    f.setTime("2100-01-01T00:00:00Z");
    expect((await run("cache prune --days 0", f.ctx)).out).toMatch(/^已刪除 2 個檔案.*剩下 0 個檔案/);
    expect((await run("cache prune --days x", f.ctx)).code).toBe(2);
  });
  test("--version", async () => {
    expect(await run("--version")).toMatchObject({ code: 0, out: expect.stringMatching(/^\d+\.\d+\.\d+$/) });
  });
});

describe("MCP", () => {
  async function connect(ctx: Context) {
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "1" });
    await Promise.all([createServer(ctx).connect(a), client.connect(b)]);
    return client;
  }
  test("the tools say where data is from and what they need", async () => {
    const { tools } = await (await connect(fake(answer).ctx)).listTools();
    expect(tools).toHaveLength(8);
    for (const tool of tools) expect(tool.description).toMatch(/來源：.*(免金鑰|需要 (CWA|TDX))/);
  });
  test("the same answer as --json", async () => {
    const f = fake(answer);
    const got = await (await connect(f.ctx)).callTool({ name: "fx_rate", arguments: {} });
    const json = JSON.parse((await run("fx --json", f.ctx)).out);
    expect(got.structuredContent).toEqual({ ...json, fromCache: false });
    expect(JSON.stringify(got.content)).toContain("1 USD = 33.120 TWD");
  });
  test("a missing key is an answer, not a crash", async () => {
    const got = await (await connect(fake(answer).ctx)).callTool({
      name: "weather_forecast",
      arguments: { county: "臺北市" },
    });
    expect(got.isError).toBe(true);
    expect(JSON.stringify(got.content)).toContain("CWA_API_KEY");
  });
});
