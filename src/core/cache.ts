import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Context } from "./context.js";

export interface Stored {
  body: Uint8Array;
  storedAt: Date;
}

/** Files in one folder. A missing, broken or unwritable file only means the answer is fetched again. */
export class FileCache {
  constructor(readonly dir: string) {}

  private path(key: string): string {
    const name = key.replace(/[^\w.-]+/g, "_").slice(0, 60);
    return join(this.dir, `${name}-${createHash("sha256").update(key).digest("hex").slice(0, 12)}`);
  }

  /** File layout: the time, a line break, the body. */
  async get(key: string): Promise<Stored | null> {
    try {
      const file = await readFile(this.path(key));
      const end = file.indexOf(10);
      const storedAt = new Date(file.subarray(0, end).toString("latin1"));
      if (end < 0 || Number.isNaN(storedAt.getTime())) return null;
      return { body: file.subarray(end + 1), storedAt };
    } catch {
      return null;
    }
  }

  async put(key: string, body: Uint8Array | string, storedAt: Date): Promise<void> {
    const path = this.path(key);
    const part = `${path}.${randomUUID()}.part`;
    try {
      await mkdir(this.dir, { recursive: true });
      await writeFile(part, Buffer.concat([Buffer.from(`${storedAt.toISOString()}\n`), Buffer.from(body)]));
      await rename(part, path);
    } catch {
      await rm(part, { force: true }).catch(() => {});
    }
  }
}

export interface Fetched<T> {
  value: T;
  fetchedAt: string;
  fromCache: boolean;
}

export type Fresh = (storedAt: Date, now: Date) => boolean;
export const forever: Fresh = () => true;
export const within =
  (hours: number): Fresh =>
  (storedAt, now) =>
    now.getTime() - storedAt.getTime() < hours * 3_600_000 && storedAt <= now;

/** The stored value if it is there, readable and fresh. */
export async function stored<T>(ctx: Context, key: string, fresh: Fresh): Promise<Fetched<T> | null> {
  const hit = await ctx.cache.get(key);
  if (!hit || !fresh(hit.storedAt, ctx.now())) return null;
  try {
    const value = JSON.parse(new TextDecoder().decode(hit.body)) as T;
    return { value, fetchedAt: hit.storedAt.toISOString(), fromCache: true };
  } catch {
    return null;
  }
}

/** The stored value while it is fresh, else what `load` gets. Only a value that parsed is stored. */
export async function cached<T>(
  ctx: Context,
  key: string,
  fresh: Fresh,
  load: () => Promise<T>,
): Promise<Fetched<T>> {
  const hit = ctx.refresh ? null : await stored<T>(ctx, key, fresh);
  if (hit) return hit;
  const value = await load();
  const now = ctx.now();
  await ctx.cache.put(key, JSON.stringify(value), now);
  return { value, fetchedAt: now.toISOString(), fromCache: false };
}
