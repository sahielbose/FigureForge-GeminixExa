import fs from "fs";
import path from "path";
import { keyFor, readCache, writeCache } from "./cache";

const FAL_MODEL = "fal-ai/hyper3d/rodin";
const QUEUE = "https://queue.fal.run";
const MESH_DIR = path.join(process.cwd(), "public", "meshes");

function auth(): string {
  const key = process.env.THREED_API_KEY;
  if (!key) throw new Error("THREED_API_KEY missing from .env.local");
  return `Key ${key}`;
}

export type MeshResult = { meshUrl: string; localPath: string; bytes: number; cached: boolean };

/** Text -> GLB via fal.ai Rodin. Submits to the queue, polls, downloads to /public/meshes. */
export async function generateMesh(prompt: string, slug: string, onLog?: (m: string) => void): Promise<MeshResult> {
  if (!fs.existsSync(MESH_DIR)) fs.mkdirSync(MESH_DIR, { recursive: true });

  const ck = keyFor("mesh", prompt);
  const hit = readCache<{ file: string; bytes: number }>(ck);
  if (hit && fs.existsSync(path.join(MESH_DIR, hit.file))) {
    onLog?.(`mesh cache hit ${hit.file}`);
    return { meshUrl: `/meshes/${hit.file}`, localPath: path.join(MESH_DIR, hit.file), bytes: hit.bytes, cached: true };
  }
  if (process.env.FF_OFFLINE === "1") throw new Error(`OFFLINE cache miss for mesh "${prompt.slice(0, 40)}…"`);

  const submit = await fetch(`${QUEUE}/${FAL_MODEL}`, {
    method: "POST",
    headers: { Authorization: auth(), "Content-Type": "application/json" },
    body: JSON.stringify({ prompt, geometry_file_format: "glb", tier: "Regular", material: "PBR" }),
  });
  if (!submit.ok) throw new Error(`fal submit ${submit.status}: ${(await submit.text()).slice(0, 300)}`);
  const { request_id } = (await submit.json()) as { request_id: string };
  onLog?.(`fal queued ${request_id}`);

  const base = `${QUEUE}/fal-ai/hyper3d/requests/${request_id}`;
  const deadline = Date.now() + 240_000;
  let payload: { model_mesh?: { url: string } } | null = null;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 4000));
    const st = await fetch(`${base}/status`, { headers: { Authorization: auth() } });
    const sj = (await st.json()) as { status?: string };
    if (sj.status === "COMPLETED") {
      const res = await fetch(base, { headers: { Authorization: auth() } });
      if (!res.ok) throw new Error(`fal result ${res.status}: ${(await res.text()).slice(0, 300)}`);
      payload = await res.json();
      break;
    }
    if (sj.status && !["IN_QUEUE", "IN_PROGRESS"].includes(sj.status)) {
      throw new Error(`fal status ${sj.status} for ${request_id}`);
    }
  }
  const url = payload?.model_mesh?.url;
  if (!url) throw new Error(`fal produced no mesh for ${request_id} (timed out after 240s)`);

  const bin = await fetch(url);
  if (!bin.ok) throw new Error(`mesh download ${bin.status}`);
  const buf = Buffer.from(await bin.arrayBuffer());
  const file = `${slug}-${ck.split("__")[1]}.glb`;
  fs.writeFileSync(path.join(MESH_DIR, file), buf);
  writeCache(ck, { file, bytes: buf.length });
  onLog?.(`mesh downloaded ${file} (${(buf.length / 1e6).toFixed(1)} MB)`);
  return { meshUrl: `/meshes/${file}`, localPath: path.join(MESH_DIR, file), bytes: buf.length, cached: false };
}
