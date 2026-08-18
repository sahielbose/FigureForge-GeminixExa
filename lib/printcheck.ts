import { execFile } from "child_process";
import path from "path";
import { promisify } from "util";
import type { PrintCheck } from "./types";
import { keyFor, readCache, writeCache } from "./cache";

const run = promisify(execFile);

/** Stage 5 - shells out to trimesh. Cached by mesh file so replays are instant. */
export async function printCheck(localMeshPath: string): Promise<PrintCheck> {
  const ck = keyFor("print", { file: path.basename(localMeshPath), v: 2 });
  const hit = readCache<PrintCheck>(ck);
  if (hit) return hit;

  const script = path.join(process.cwd(), "scripts", "printcheck.py");
  const { stdout } = await run("python3", [script, localMeshPath], { timeout: 120_000, maxBuffer: 1 << 20 });
  const parsed = JSON.parse(stdout.trim()) as PrintCheck;
  writeCache(ck, parsed);
  return parsed;
}
