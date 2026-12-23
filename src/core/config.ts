import { homedir } from "node:os";
import { join } from "node:path";
import { TwLifeError } from "./errors.js";

const NAME = "tw-life-api-toolbox";

export function cacheDir(env: Record<string, string | undefined>): string {
  if (env.TW_LIFE_CACHE_DIR) return env.TW_LIFE_CACHE_DIR;
  if (process.platform === "win32" && env.LOCALAPPDATA) return join(env.LOCALAPPDATA, NAME);
  return join(env.XDG_CACHE_HOME || join(homedir(), ".cache"), NAME);
}

export function requireKey(
  env: Record<string, string | undefined>,
  name: string,
  what: string,
  howTo: string,
): string {
  const value = env[name]?.trim();
  if (!value) throw new TwLifeError("MISSING_API_KEY", `${what}需要環境變數 ${name}，目前沒有設定`, howTo);
  return value;
}
