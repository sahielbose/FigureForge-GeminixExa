import fs from "fs";
import path from "path";
import crypto from "crypto";

const CACHE_DIR = path.join(process.cwd(), ".cache");

function ensure() {
  if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true });
}

export function keyFor(ns: string, input: unknown): string {
  const h = crypto.createHash("sha1").update(JSON.stringify(input)).digest("hex").slice(0, 20);
  return `${ns}__${h}`;
}

export function readCache<T>(key: string): T | null {
  ensure();
  const f = path.join(CACHE_DIR, `${key}.json`);
  if (!fs.existsSync(f)) return null;
  try {
    return JSON.parse(fs.readFileSync(f, "utf8")) as T;
  } catch {
    return null;
  }
}

export function writeCache(key: string, value: unknown): void {
  ensure();
  fs.writeFileSync(path.join(CACHE_DIR, `${key}.json`), JSON.stringify(value, null, 2));
}

/** Disk-cached call. OFFLINE=1 turns a miss into a hard error so stage demos never silently hit the network. */
export async function cached<T>(
  ns: string,
  input: unknown,
  fn: () => Promise<T>
): Promise<{ value: T; hit: boolean }> {
  const key = keyFor(ns, input);
  const hitVal = readCache<T>(key);
  if (hitVal !== null) return { value: hitVal, hit: true };
  if (process.env.FF_OFFLINE === "1") {
    throw new Error(`OFFLINE cache miss for ${ns} (key ${key}) — pre-warm this input before going offline`);
  }
  const value = await fn();
  writeCache(key, value);
  return { value, hit: false };
}
