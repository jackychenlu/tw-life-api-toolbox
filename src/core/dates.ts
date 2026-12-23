import { invalid } from "./errors.js";

const TAIPEI = 8 * 3_600_000;
const DAY = 86_400_000;

/** Taiwan has no daylight saving, so its clock is always UTC+8. */
const taipei = (at: Date) => new Date(at.getTime() + TAIPEI).toISOString();
export const taipeiDate = (at: Date): string => taipei(at).slice(0, 10);
export const taipeiTime = (at: Date): string => taipei(at).slice(11, 16);

export const isDate = (text: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(text) &&
  !Number.isNaN(Date.parse(`${text}T00:00:00Z`)) &&
  new Date(`${text}T00:00:00Z`).toISOString().startsWith(text);

export function checkDate(text: string): string {
  if (!isDate(text)) throw invalid(`日期「${text}」不對`, "請寫成 YYYY-MM-DD，例如 2026-12-23");
  return text;
}

export const addDays = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

/** 1151221 (year 115 of the ROC calendar) → 2026-12-21; null when it is not a whole, real date. */
export function fromRoc(text: string): string | null {
  const match = /^(\d{2,3})(\d{2})(\d{2})$/.exec(text.trim());
  if (!match) return null;
  const date = `${Number(match[1]) + 1911}-${match[2]}-${match[3]}`;
  return isDate(date) ? date : null;
}

/** 2026-11 plus n months */
export function addMonths(month: string, n: number): string {
  const [year = 0, m = 1] = month.split("-").map(Number);
  const index = year * 12 + m - 1 + n;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}
