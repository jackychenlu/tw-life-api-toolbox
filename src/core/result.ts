export interface Source {
  agency: string;
  dataset: string;
  /** the dataset's public page, never an address carrying a key */
  url: string;
  license: string;
  attribution: string;
}

export interface ToolResult<T> {
  ok: true;
  data: T;
  source: Source;
  /** when the data itself is from: ISO 8601 or a period; null when the source does not say */
  dataTime: string | null;
  fetchedAt: string;
  fromCache: boolean;
  notes?: string[];
}

export const OPEN_DATA_LICENSE = "政府資料開放授權條款－第1版";

export function openData(agency: string, dataset: string, url: string): Source {
  return {
    agency,
    dataset,
    url,
    license: OPEN_DATA_LICENSE,
    attribution: `資料來源：${agency}「${dataset}」，依${OPEN_DATA_LICENSE}（https://data.gov.tw/license）使用`,
  };
}
