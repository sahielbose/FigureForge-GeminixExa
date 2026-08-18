import { execFile } from "child_process";
import path from "path";
import { promisify } from "util";
import type { PrintCheck } from "./types";
import { keyFor, readCache, writeCache } from "./cache";

const run = promisify(execFile);

/** Stage 5 - trimesh. Locally this shells out to scripts/printcheck.py; on Vercel there is
 *  no python3 binary in the Node runtime, so it calls the api/printcheck.py Python Function
 *  with the durable Blob mesh URL instead. Cached by mesh file so replays are instant. */
export async function printCheck(localMeshPath: string, meshUrl?: string): Promise<PrintCheck> {
  const ck = keyFor("print", { file: path.basename(localMeshPath), v: 2 });
  const hit = await readCache<PrintCheck>(ck);
  if (hit) return hit;

  let parsed: PrintCheck;
  if (process.env.VERCEL) {
    const base = `https://${process.env.VERCEL_URL}`;
    const abs = meshUrl?.startsWith("http") ? meshUrl : `${base}${meshUrl ?? ""}`;
    const res = await fetch(`${base}/api/printcheck`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ meshUrl: abs }),
    });
    if (!res.ok) throw new Error(`printcheck fn ${res.status}: ${(await res.text()).slice(0, 200)}`);
    parsed = (await res.json()) as PrintCheck;
  } else {
    const script = path.join(process.cwd(), "scripts", "printcheck.py");
    const { stdout } = await run("python3", [script, localMeshPath], { timeout: 120_000, maxBuffer: 1 << 20 });
    parsed = JSON.parse(stdout.trim()) as PrintCheck;
  }
  await writeCache(ck, parsed);
  return parsed;
}
