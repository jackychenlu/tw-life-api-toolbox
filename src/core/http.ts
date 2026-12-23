import { readFileSync } from "node:fs";
import type { Context } from "./context.js";
import { TwLifeError } from "./errors.js";

const { version } = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as {
  version: string;
};
export const VERSION = version;

const RETRY_WAITS = [500, 1500];

export interface Request {
  /** the source's name, for messages */
  source: string;
  url: string;
  headers?: Record<string, string>;
  /** sent as a form with POST */
  form?: Record<string, string>;
  timeoutMs?: number;
  /** what a refused key means here */
  onUnauthorized?: string;
}

/**
 * One request to an official source. Only network failures and 5xx are tried again, twice at most;
 * a 429 or any other 4xx is final. Messages never carry the address, which may hold a key.
 */
export async function request(ctx: Context, req: Request): Promise<Uint8Array<ArrayBuffer>> {
  for (let attempt = 0; ; attempt++) {
    let status = 0;
    try {
      const response = await ctx.fetch(req.url, {
        method: req.form ? "POST" : "GET",
        headers: { "User-Agent": `tw-life-api-toolbox/${VERSION}`, ...req.headers },
        body: req.form ? new URLSearchParams(req.form) : undefined,
        signal: AbortSignal.timeout(req.timeoutMs ?? 10_000),
      });
      status = response.status;
      if (response.ok) return new Uint8Array(await response.arrayBuffer());
      await response.body?.cancel();
    } catch {
      status = 0;
    }
    if (status === 429) {
      throw new TwLifeError("RATE_LIMITED", `${req.source}說查詢太頻繁`, "請過幾分鐘再試，不要連續重試");
    }
    if (req.onUnauthorized && [400, 401, 403].includes(status)) {
      throw new TwLifeError("INVALID_API_KEY", `${req.source}不接受這組金鑰`, req.onUnauthorized);
    }
    if (status === 404) throw new TwLifeError("NOT_FOUND", `${req.source}沒有這份資料`);
    const wait = RETRY_WAITS[attempt];
    if ((status !== 0 && status < 500) || wait === undefined) {
      const why = status ? `HTTP ${status}` : "連不上或逾時";
      throw new TwLifeError("SOURCE_UNAVAILABLE", `${req.source}目前無法使用（${why}）`, "請稍後再試");
    }
    await ctx.sleep(wait);
  }
}

export async function requestText(ctx: Context, req: Request): Promise<string> {
  return new TextDecoder().decode(await request(ctx, req));
}
