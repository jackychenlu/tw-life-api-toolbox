<div align="center">

<h1>tw-life-api-toolbox 🧰</h1>

<p align="center">
  <img src="https://img.shields.io/badge/node-22.12%2B-339933?style=for-the-badge" alt="node: 22.12+">
  <img src="https://img.shields.io/badge/data-official%20open%20data-1f6feb?style=for-the-badge" alt="data: official open data">
  <img src="https://img.shields.io/badge/mcp-supported-6f42c1?style=for-the-badge" alt="mcp: supported">
  <img src="https://img.shields.io/badge/license-MIT-30363d?style=for-the-badge" alt="license: MIT">
</p>

<h3>English | <a href="README.md">繁體中文</a></h3>

Look up everyday Taiwan data: <b>receipt lottery, fuel prices, exchange rate, weather, trains and property deals</b>.<br>
Use it in a terminal, or connect it to Claude or another AI assistant that supports MCP.

<br>

![tw-life --help lists all the queries](docs/help.png)

<i>Output is in Traditional Chinese, and so are the place names you type.</i>

</div>

## Features 🎯

- [x] **Every result names its source**, licence and data time, and says whether it came from the cache
- [x] **Never guesses a number**: when something isn't found or a source has changed, you get an error
- [x] **Goes straight to the official sites**, with no server in between and no telemetry. The cache stays on your computer
- [x] **One set of queries, two ways to use it**: terminal commands and MCP tools
- [x] **Most queries need no key**

| What you can look up | Source | Key | Status |
|---|---|---|---|
| Uniform invoice (receipt lottery) numbers, and checking many at once | Ministry of Finance | None | Works |
| CPC fuel prices | CPC Corporation, Taiwan | None | Works |
| TWD/USD closing rate (since 2008) | Central Bank | None | Works |
| Property deals: sales, presales, rentals | Ministry of the Interior | None | Works |
| 36-hour weather forecast | Central Weather Administration | Yes, free | Built from the official docs, **not yet tested with a real key** |
| Taiwan Railway and High Speed Rail timetables and fares | Ministry of Transportation TDX | Yes, free | Built from the official docs, **not yet tested with a real key** |

## Requirements 📦

| You need | What for |
| :-- | :-- |
| Node.js 22.12 or later | Running it |
| Internet access | The first time you look something up. After that the cache is used first |
| A free key from the Central Weather Administration or TDX | Only for weather and trains |

## Quick start 🚀

You need Node.js 22.12 or later. It isn't on npm yet, so install it from the GitHub release:

```bash
npm install -g https://github.com/jackychenlu/tw-life-api-toolbox/releases/download/v0.3.0/tw-life-api-toolbox-0.3.0.tgz

tw-life invoice latest
tw-life fuel
```

```text
中油油價 2026-12-21 至 2026-12-27
  92 無鉛 31.2 元／公升
  95 無鉛 32.7 元／公升
  98 無鉛 34.7 元／公升
  超級柴油 29.9 元／公升
```

These are CPC's fuel prices for the week, in NT$ per litre: 92, 95 and 98 unleaded (無鉛), then premium diesel (超級柴油).

## How it works 🧭

```mermaid
flowchart LR
    U["You<br>in a terminal"] --> Q["tw-life<br>one set of queries"]
    A["AI assistant"] <-->|"MCP"| Q
    Q --> C{"In the cache?"}
    C -->|"yes"| R["Result<br>with source, licence, data time"]
    C -->|"no"| G["Official sites<br>Finance, CPC, Central Bank,<br>Interior, Weather, TDX"]
    G -->|"format is right"| R
    G -->|"not found or changed"| E["An error<br>never a guess"]
```

## Commands 🎮

```bash
tw-life invoice latest --period 2026-09        # the first month of the two-month period
tw-life invoice check 02096005 12345678        # you can give many at once
tw-life fx --date 2026-12-01
tw-life realestate 臺北市 大安區               # Taipei City, Da'an District: latest release, about ten days
tw-life realestate 臺北市 大安區 --from 2026-04 --to 2026-06
tw-life weather 臺北市                         # Taipei City
tw-life tra 臺北 臺中 --time 18:00             # Taiwan Railway, Taipei to Taichung
tw-life thsr 臺北 左營 --date 2026-12-31       # High Speed Rail, Taipei to Zuoying
```

Counties, districts and stations have to be in Chinese. Every command takes `--json` for the full data and `--no-cache` to look it up again.

## Connecting an AI assistant (MCP) 🤖

Install it as above, then add this to your MCP config (Claude Desktop's `claude_desktop_config.json`, for example). Without keys, leave out `env`, and everything else still works.

```json
{
  "mcpServers": {
    "tw-life": {
      "command": "tw-life",
      "args": ["mcp"],
      "env": {
        "CWA_API_KEY": "your authorization code",
        "TDX_CLIENT_ID": "your Client Id",
        "TDX_CLIENT_SECRET": "your Client Secret"
      }
    }
  }
}
```

For Claude Code, use `claude mcp add tw-life -- tw-life mcp`.

| Tool | Required | Optional |
|---|---|---|
| `invoice_latest` | | `period` |
| `invoice_check` | `numbers` | `period` |
| `fuel_prices` | | |
| `fx_rate` | | `currency`, `date` |
| `weather_forecast` | `county` | |
| `tra_timetable`, `thsr_timetable` | `from`, `to` | `date`, `time`, `limit` |
| `realestate_search` | `county` | `district`, `type`, `from`, `to`, `limit`, `includeAddress` |

Every tool also has `refresh`. Set it to `true` to skip the cache.

## Keys 🔑

Only weather and trains need one. They are free, and only read from environment variables.

| Environment variable | Where to get it |
|---|---|
| `CWA_API_KEY` | Register at the [CWA open data platform](https://opendata.cwa.gov.tw) to get an authorization code |
| `TDX_CLIENT_ID`, `TDX_CLIENT_SECRET` | Register at [TDX (Transport Data eXchange)](https://tdx.transportdata.tw) and find them in the member centre |
| `TW_LIFE_CACHE_DIR` | Optional. Changes the cache folder |

## Cache 💾

It is kept in `~/.cache/tw-life-api-toolbox` (on Windows, `%LOCALAPPDATA%\tw-life-api-toolbox`). Property deal files take the most space, about 17 MB per quarter, and are not deleted automatically.

```bash
tw-life cache                    # location and size
tw-life cache prune              # delete what was saved more than 30 days ago
tw-life cache prune --days 0     # delete everything
```

Whatever you delete is downloaded again the next time you look it up. Receipt lottery periods you have looked up are kept, because the official site only offers the last six.

## Output format 📄

```json
{
  "ok": true,
  "data": {},
  "source": { "agency": "", "dataset": "", "url": "", "license": "", "attribution": "" },
  "dataTime": "2026-12-21",
  "fetchedAt": "2026-12-23T04:00:00.000Z",
  "fromCache": false,
  "notes": []
}
```

This is what you get from `--json` and in MCP's `structuredContent`. A failure gives no JSON: the command line writes the message to stderr and exits with `1` (`2` for a mistyped command), and MCP returns `isError`. The message ends with a code: `MISSING_API_KEY`, `INVALID_API_KEY`, `INVALID_ARGUMENT`, `NOT_FOUND`, `SOURCE_UNAVAILABLE`, `SOURCE_CHANGED` or `RATE_LIMITED`.

## Good to know before you use it ⚠️

- **Receipt lottery**: only the last six periods, without the prizes reserved for cloud invoices. To claim a prize, go by the Ministry of Finance's announcement.
- **Exchange rate**: the interbank closing rate, not the rate a bank gives its customers.
- **Trains**: scheduled times, without delays. You can't book tickets.
- **Property deals**: they are reported after the sale, so the last month or two are incomplete. Asking for certain months downloads about 17 MB per quarter, so the first time is slower. You can look up 12 months at most. Addresses are hidden by default.

## FAQ 🤔

### ❓ I get `MISSING_API_KEY`

Weather and trains need a key. See [Keys](#keys-). Other queries aren't affected.

### ❓ I get `SOURCE_CHANGED`

An official site changed its format, and the tool would rather fail than guess. Please [report it](https://github.com/jackychenlu/tw-life-api-toolbox/issues/new/choose).

### ❓ I want the latest data, not the cache

Add `--no-cache`. In an AI assistant, set the tool's `refresh` to `true`.

### ❓ I can't check an old receipt

The official site only offers the last six periods. Periods you have looked up before stay in the cache.

## Development 🛠️

```bash
npm ci
npm run lint && npm run typecheck && npm test
npm run test:live     # really connects to the official sources. Skips those without a key
```

These documents are in Chinese: [CONTRIBUTING.md](CONTRIBUTING.md) on how to contribute, [SPEC.md](SPEC.md) for the specification, and [DATA_SOURCES.md](DATA_SOURCES.md) for how each source and its licence were checked. If the data differs from the official figures, please [report a data error](https://github.com/jackychenlu/tw-life-api-toolbox/issues/new/choose).

## License 📝

The code is under [MIT](LICENSE). The data belongs to each agency. When you use it, keep the attribution that comes with the result.
