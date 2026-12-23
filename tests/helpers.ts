import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished } from "vitest";
import { FileCache } from "../src/core/cache.js";
import { type Context, createContext } from "../src/core/context.js";

export const fixture = (name: string) => readFileSync(new URL(`fixtures/${name}`, import.meta.url));

export interface Call {
  url: string;
  init: RequestInit | undefined;
}
type Answer = Response | Buffer | string | Error;

/** A context whose requests go to `answer`; anything it does not know fails the test. */
export function fake(
  answer: (url: string, count: number) => Answer | undefined,
  overrides: Partial<Context> = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "tw-life-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const calls: Call[] = [];
  const waits: number[] = [];
  let time = new Date("2026-12-23T04:00:00Z"); // noon in Taiwan
  const ctx = createContext({
    env: {},
    cache: new FileCache(dir),
    now: () => time,
    sleep: async (ms) => {
      waits.push(ms);
    },
    fetch: async (input, init) => {
      const url = String(input);
      calls.push({ url, init });
      const got = answer(url, calls.length);
      if (got === undefined) throw new Error(`unexpected request: ${url}`);
      if (got instanceof Error) throw got;
      return got instanceof Response
        ? got
        : new Response(typeof got === "string" ? got : new Uint8Array(got));
    },
    ...overrides,
  });
  return {
    ctx,
    calls,
    waits,
    dir,
    setTime: (iso: string) => {
      time = new Date(iso);
    },
  };
}

export const status = (code: number) => new Response("", { status: code });
