// Asks every official source once and checks that the answers still read. Not part of CI: it needs the network,
// and the weather and train checks need your own keys. Sources without a key are reported as skipped.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createContext,
  fuelPrices,
  fxRate,
  invoiceCheck,
  invoiceLatest,
  realestateSearch,
  thsrTimetable,
  traTimetable,
  weatherForecast,
} from "../dist/index.js";

const dir = await mkdtemp(join(tmpdir(), "tw-life-live-"));
const ctx = createContext({ env: { ...process.env, TW_LIFE_CACHE_DIR: dir } });

const checks = [
  ["invoice latest", (c) => invoiceLatest(c, {}), (d) => d.firstPrizes.length > 0],
  ["invoice check", (c) => invoiceCheck(c, { numbers: ["00000000"] }), (d) => d.results.length === 1],
  ["fuel", (c) => fuelPrices(c), (d) => d.prices.gasoline95 > 0],
  ["fx", (c) => fxRate(c, {}), (d) => d.rate > 0],
  ["realestate", (c) => realestateSearch(c, { county: "臺北市" }), (d) => d.count > 0],
  ["weather", (c) => weatherForecast(c, { county: "臺北市" }), (d) => d.slots.length > 0, ["CWA_API_KEY"]],
  [
    "tra",
    (c) => traTimetable(c, { from: "臺北", to: "臺中", time: "00:00" }),
    (d) => d.total > 0,
    ["TDX_CLIENT_ID", "TDX_CLIENT_SECRET"],
  ],
  [
    "thsr",
    (c) => thsrTimetable(c, { from: "臺北", to: "左營", time: "00:00" }),
    (d) => d.total > 0,
    ["TDX_CLIENT_ID", "TDX_CLIENT_SECRET"],
  ],
];

let failed = 0;
for (const [name, run, good, keys = []] of checks) {
  const missing = keys.filter((key) => !process.env[key]);
  if (missing.length > 0) {
    console.log(`skip  ${name}: ${missing.join(", ")} not set`);
    continue;
  }
  try {
    const first = await run(ctx);
    const second = await run(ctx);
    if (!good(first.data)) throw new Error("unexpected data");
    if (!second.fromCache) throw new Error("the second query was not answered from the cache");
    console.log(`ok    ${name}: ${first.dataTime}`);
  } catch (error) {
    failed++;
    console.log(`FAIL  ${name}: ${error.message}`);
  }
}
await rm(dir, { recursive: true, force: true });
process.exitCode = failed > 0 ? 1 : 0;
