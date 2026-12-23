import { TwLifeError } from "./errors.js";
import { redact } from "./redact.js";

/** An error as the user sees it, without keys. Anything unexpected keeps its message, never its stack. */
export function describe(error: unknown, env: Record<string, string | undefined>): string {
  const text =
    error instanceof TwLifeError
      ? `${error.message}${error.hint ? `\n${error.hint}` : ""}（${error.code}）`
      : `程式發生沒有預期的錯誤：${error instanceof Error ? error.message : String(error)}`;
  return redact(text, [env.CWA_API_KEY, env.TDX_CLIENT_ID, env.TDX_CLIENT_SECRET]);
}
