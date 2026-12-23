#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Command, InvalidArgumentError } from "commander";
import type { z } from "zod";
import type { CacheSize } from "./core/cache.js";
import { type Context, createContext } from "./core/context.js";
import { invalid } from "./core/errors.js";
import { VERSION } from "./core/http.js";
import { describe } from "./core/report.js";
import { startMcp } from "./mcp.js";
import { type Tool, tools, toText } from "./tools.js";

export interface Output {
  out: (text: string) => void;
  err: (text: string) => void;
}

const whole = (text: string) => {
  if (!/^\d+$/.test(text)) throw new InvalidArgumentError("要是正整數");
  return Number(text);
};

const amount = ({ files, bytes }: CacheSize) => `${files} 個檔案、${(bytes / 1_000_000).toFixed(1)} MB`;

/** Run one command line and return the exit code. */
export async function main(argv: string[], ctx: Context, io: Output): Promise<number> {
  let code = 0;
  const program = new Command("tw-life")
    .description("台灣生活資料查詢，只用官方開放資料")
    .version(VERSION)
    .exitOverride()
    .configureOutput({
      writeOut: (s) => io.out(s.trimEnd()),
      writeErr: (s) => io.err(s.trimEnd()),
    });

  const query = <I extends z.ZodObject, T>(command: Command, tool: Tool<I, T>, args: () => unknown) =>
    command
      .option("--json", "輸出完整 JSON")
      .option("--no-cache", "不用快取，重新向官方查詢")
      .action(async () => {
        const { json, cache } = command.opts<{ json?: boolean; cache: boolean }>();
        const input = tool.input.safeParse(args());
        if (!input.success) {
          throw invalid(input.error.issues.map((i) => `${i.path.join(".")}：${i.message}`).join("；"));
        }
        const result = await tool.run({ ...ctx, refresh: !cache }, input.data);
        io.out(json ? JSON.stringify(result, null, 2) : toText(tool, result));
      });

  const invoice = program.command("invoice").description("統一發票");
  const latest = invoice.command("latest").description("中獎號碼").option("--period <YYYY-MM>", "期別");
  query(latest, tools.invoice_latest, () => latest.opts());
  const check = invoice
    .command("check")
    .description("對獎")
    .argument("<號碼...>", "8 位數發票號碼，可以給很多張")
    .option("--period <YYYY-MM>", "期別");
  query(check, tools.invoice_check, () => ({ numbers: check.args, ...check.opts() }));

  query(program.command("fuel").description("中油油價"), tools.fuel_prices, () => ({}));

  const fx = program
    .command("fx")
    .description("新臺幣對美元收盤匯率")
    .argument("[幣別]", "目前只有 USD")
    .option("--date <YYYY-MM-DD>", "日期");
  query(fx, tools.fx_rate, () => ({ currency: fx.args[0], ...fx.opts() }));

  const weather = program
    .command("weather")
    .description("36 小時天氣預報（要 CWA_API_KEY）")
    .argument("<縣市>");
  query(weather, tools.weather_forecast, () => ({ county: weather.args[0] }));

  for (const [name, label, tool] of [
    ["tra", "臺鐵時刻表（要 TDX 金鑰）", tools.tra_timetable],
    ["thsr", "高鐵時刻表（要 TDX 金鑰）", tools.thsr_timetable],
  ] as const) {
    const command = program
      .command(name)
      .description(label)
      .argument("<起站>")
      .argument("<訖站>")
      .option("--date <YYYY-MM-DD>", "日期，預設今天")
      .option("--time <HH:MM>", "這個時間之後")
      .option("--limit <數量>", "最多幾班", whole);
    query(command, tool, () => ({ from: command.args[0], to: command.args[1], ...command.opts() }));
  }

  const land = program
    .command("realestate")
    .description("實價登錄")
    .argument("<縣市>")
    .argument("[行政區]")
    .option("--type <sale|presale|rent>", "買賣、預售屋、租賃")
    .option("--from <YYYY-MM>", "成交月份從")
    .option("--to <YYYY-MM>", "成交月份到")
    .option("--limit <數量>", "最多幾筆明細", whole)
    .option("--include-address", "明細附上區段化門牌");
  query(land, tools.realestate_search, () => ({
    county: land.args[0],
    district: land.args[1],
    ...land.opts(),
  }));

  const cache = program
    .command("cache")
    .description("快取的位置與大小")
    .action(async () => {
      io.out(`${ctx.cache.dir}\n${amount(await ctx.cache.size())}`);
    });
  cache
    .command("prune")
    .description("刪除舊的快取，之後查詢會重新下載；查過的發票期別會留著")
    .option("--days <天數>", "刪除幾天以前存的，0 是全部", whole, 30)
    .action(async (options: { days: number }) => {
      const before = new Date(ctx.now().getTime() - options.days * 86_400_000);
      io.out(`已刪除 ${amount(await ctx.cache.prune(before))}，剩下 ${amount(await ctx.cache.size())}`);
    });

  program
    .command("mcp")
    .description("啟動 MCP server（stdio）")
    .action(() => startMcp());

  try {
    await program.parseAsync(argv, { from: "user" });
  } catch (e) {
    // commander has already printed its own message
    if (e instanceof Error && "exitCode" in e) code = (e.exitCode as number) ? 2 : 0;
    else {
      io.err(`錯誤：${describe(e, ctx.env)}`);
      code = 1;
    }
  }
  return code;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const ctx = createContext({ progress: (message) => console.error(message) });
  process.exitCode = await main(process.argv.slice(2), ctx, { out: console.log, err: console.error });
}
