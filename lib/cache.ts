import fs from "fs";
import path from "path";
import crypto from "crypto";

const CACHE_DIR = path.join(process.cwd(), ".cache");

// Vercel's serverless filesystem is read-only outside /tmp, and /tmp doesn't persist
// across invocations or get served publicly. `VERCEL` is set by the platform in every
// deployed environment (production, preview, `vercel dev`) but never in a plain local
// `next dev` - so local dev keeps the fast disk cache (including the documented
// FF_OFFLINE replay-in-milliseconds demo path) and only a real deployment uses Blob.
const USE_BLOB = !!process.env.VERCEL;

function ensureLocalDir() {
  if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true });
}

export function keyFor(ns: string, input: unknown): string {
  const h = crypto.createHash("sha1").update(JSON.stringify(input)).digest("hex").slice(0, 20);
  return `${ns}__${h}`;
}

async function blobRead<T>(key: string): Promise<T | null> {
  const { list } = await import("@vercel/blob");
  const pathname = `cache/${key}.json`;
  const { blobs } = await list({ prefix: pathname, limit: 1 });
  const hit = blobs.find((b) => b.pathname === pathname);
  if (!hit) return null;
  const res = await fetch(hit.url, { cache: "no-store" });
  if (!res.ok) return null;
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function blobWrite(key: string, value: unknown): Promise<void> {
  const { put } = await import("@vercel/blob");
  await put(`cache/${key}.json`, JSON.stringify(value), {
    access: "public",
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: "application/json",
  });
}

export async function readCache<T>(key: string): Promise<T | null> {
  if (USE_BLOB) return blobRead<T>(key);
  ensureLocalDir();
  const f = path.join(CACHE_DIR, `${key}.json`);
  if (!fs.existsSync(f)) return null;
  try {
    return JSON.parse(fs.readFileSync(f, "utf8")) as T;
  } catch {
    return null;
  }
}

export async function writeCache(key: string, value: unknown): Promise<void> {
  if (USE_BLOB) return blobWrite(key, value);
  ensureLocalDir();
  fs.writeFileSync(path.join(CACHE_DIR, `${key}.json`), JSON.stringify(value, null, 2));
}

/** Cached call. OFFLINE=1 turns a miss into a hard error so stage demos never silently hit the network. */
export async function cached<T>(
  ns: string,
  input: unknown,
  fn: () => Promise<T>
): Promise<{ value: T; hit: boolean }> {
  const key = keyFor(ns, input);
  const hitVal = await readCache<T>(key);
  if (hitVal !== null) return { value: hitVal, hit: true };
  if (process.env.FF_OFFLINE === "1") {
    throw new Error(`OFFLINE cache miss for ${ns} (key ${key}) — pre-warm this input before going offline`);
  }
  const value = await fn();
  await writeCache(key, value);
  return { value, hit: false };
}
