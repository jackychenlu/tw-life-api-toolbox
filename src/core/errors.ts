export type ErrorCode =
  | "MISSING_API_KEY"
  | "INVALID_API_KEY"
  | "INVALID_ARGUMENT"
  | "NOT_FOUND"
  | "SOURCE_UNAVAILABLE"
  | "SOURCE_CHANGED"
  | "RATE_LIMITED";

/** A failure the user can act on: the message says what happened and what to do next. */
export class TwLifeError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly hint?: string,
  ) {
    super(message);
    this.name = "TwLifeError";
  }
}

export const invalid = (message: string, hint?: string) => new TwLifeError("INVALID_ARGUMENT", message, hint);
export const notFound = (message: string, hint?: string) => new TwLifeError("NOT_FOUND", message, hint);

/** The source answered in a shape this version does not know. Nothing half-read is ever returned. */
export const changed = (source: string, detail: string) =>
  new TwLifeError(
    "SOURCE_CHANGED",
    `${source}的資料格式和預期不同（${detail}），來源可能改版了`,
    "請到 https://github.com/jackychenlu/tw-life-api-toolbox/issues 回報，附上這段訊息",
  );
