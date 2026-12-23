const PATTERNS: [RegExp, string][] = [
  [/((?:[?&]|\b)(?:Authorization|client_id|client_secret|access_token)=)[^&\s"']+/gi, "$1***"],
  [/(Bearer\s+)[\w.~+/=-]+/gi, "$1***"],
  [/("(?:access_token|client_secret|Authorization)"\s*:\s*")[^"]+/gi, "$1***"],
  [/\bCWA-[0-9A-F-]{8,}/gi, "***"],
];

/** Take keys out of text before anyone sees it; `secrets` are values to hide wherever they are. */
export function redact(text: string, secrets: (string | undefined)[] = []): string {
  let out = text;
  for (const secret of secrets) {
    if (!secret) continue;
    out = out.replaceAll(secret, "***").replaceAll(encodeURIComponent(secret), "***");
  }
  for (const [pattern, replacement] of PATTERNS) out = out.replace(pattern, replacement);
  return out;
}
