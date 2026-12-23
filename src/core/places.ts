import { invalid } from "./errors.js";

/** County names and the letters the land ministry's files use for them. */
export const COUNTIES: Record<string, string> = {
  臺北市: "a",
  新北市: "f",
  基隆市: "c",
  桃園市: "h",
  新竹市: "o",
  新竹縣: "j",
  苗栗縣: "k",
  臺中市: "b",
  彰化縣: "n",
  南投縣: "m",
  雲林縣: "p",
  嘉義市: "i",
  嘉義縣: "q",
  臺南市: "d",
  高雄市: "e",
  屏東縣: "t",
  宜蘭縣: "g",
  花蓮縣: "u",
  臺東縣: "v",
  澎湖縣: "x",
  金門縣: "w",
  連江縣: "z",
};

export const normalizePlace = (text: string): string =>
  text.normalize("NFKC").replace(/\s/g, "").replaceAll("台", "臺");

/** 台北, 臺北市, 馬祖… → the official name. 新竹 and 嘉義 are two places each, so they are asked back. */
export function county(input: string): string {
  const name = normalizePlace(input);
  if (Object.hasOwn(COUNTIES, name)) return name;
  if (name === "馬祖") return "連江縣";
  const bare = name.replace(/[市縣]$/, "");
  const found = Object.keys(COUNTIES).filter((c) => c.slice(0, -1) === bare);
  // 桃園縣, 臺北縣… are names of the past: only take a bare name or a single match
  if (found.length === 1 && found[0] && bare === name) return found[0];
  if (found.length > 1) throw invalid(`「${input}」有兩個：${found.join("、")}`, "請寫完整名稱");
  throw invalid(`找不到縣市「${input}」`, `可用：${Object.keys(COUNTIES).join("、")}`);
}
