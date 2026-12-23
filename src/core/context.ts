import { FileCache } from "./cache.js";
import { cacheDir } from "./config.js";

/** Everything a module needs from outside, so tests can replace all of it. */
export interface Context {
  fetch: typeof fetch;
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
  env: Record<string, string | undefined>;
  cache: FileCache;
  /** ignore cached answers (what is fetched is still stored) */
  refresh: boolean;
  /** progress of long downloads */
  progress: (message: string) => void;
}

export function createContext(overrides: Partial<Context> = {}): Context {
  const env = overrides.env ?? process.env;
  return {
    fetch: globalThis.fetch,
    now: () => new Date(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    env,
    cache: overrides.cache ?? new FileCache(cacheDir(env)),
    refresh: false,
    progress: () => {},
    ...overrides,
  };
}
