import fs from "fs";
import path from "path";
import { keyFor, readCache, writeCache } from "./cache";

/** Stage 4 - text to 3D via Hunyuan3D.
 *
 *  Hunyuan3D is image-conditioned, so text reaches it in two hops:
 *    flux/schnell  (text -> 1024px image, ~2s)
 *    hunyuan3d/v2/turbo (image -> textured GLB, ~30s)
 *  Verified end to end: genuine glTF 2.0 binary, ~40k triangles, ~31s total.
 *  That is roughly 3x faster than the Rodin text-to-3D path it replaces. */

const FLUX = "https://fal.run/fal-ai/flux/schnell";
const HUNYUAN = "https://fal.run/fal-ai/hunyuan3d/v2/turbo";
const MESH_DIR = path.join(process.cwd(), "public", "meshes");
const STEP_TIMEOUT_MS = 240_000; // fal latency is highly variable: 28s observed, 98s also observed

function auth(): string {
  const key = process.env.THREED_API_KEY;
  if (!key) throw new Error("THREED_API_KEY missing from .env.local");
  return `Key ${key}`;
}

async function postJson<T>(url: string, body: unknown, label: string): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), STEP_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { Authorization: auth(), "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`${label} ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return (await res.json()) as T;
  } catch (e) {
    if ((e as Error).name === "AbortError") throw new Error(`${label} exceeded ${STEP_TIMEOUT_MS / 1000}s`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export type MeshResult = {
  meshUrl: string;
  localPath: string;
  bytes: number;
  cached: boolean;
  conceptImageUrl: string | null;
  seconds: number;
};

export async function generateMesh(prompt: string, slug: string, onLog?: (m: string) => void): Promise<MeshResult> {
  if (!fs.existsSync(MESH_DIR)) fs.mkdirSync(MESH_DIR, { recursive: true });

  const ck = keyFor("mesh-hunyuan", prompt);
  const hit = readCache<{ file: string; bytes: number; image: string | null }>(ck);
  if (hit && fs.existsSync(path.join(MESH_DIR, hit.file))) {
    onLog?.(`mesh cache hit ${hit.file}`);
    return { meshUrl: `/meshes/${hit.file}`, localPath: path.join(MESH_DIR, hit.file), bytes: hit.bytes, cached: true, conceptImageUrl: hit.image, seconds: 0 };
  }
  if (process.env.FF_OFFLINE === "1") throw new Error(`OFFLINE cache miss for mesh "${prompt.slice(0, 40)}…"`);

  const t0 = Date.now();

  const img = await postJson<{ images?: { url: string }[] }>(
    FLUX,
    { prompt, image_size: "square_hd", num_inference_steps: 4, enable_safety_checker: false },
    "flux/schnell"
  );
  const imageUrl = img.images?.[0]?.url;
  if (!imageUrl) throw new Error("flux/schnell returned no image");
  onLog?.(`concept image ready (${((Date.now() - t0) / 1000).toFixed(1)}s)`);

  const mesh = await postJson<{ model_mesh?: { url: string; file_size?: number } }>(
    HUNYUAN,
    { input_image_url: imageUrl, textured_mesh: true },
    "hunyuan3d/v2/turbo"
  );
  const meshUrl = mesh.model_mesh?.url;
  if (!meshUrl) throw new Error("hunyuan3d returned no model_mesh.url");

  const bin = await fetch(meshUrl);
  if (!bin.ok) throw new Error(`mesh download ${bin.status}`);
  const buf = Buffer.from(await bin.arrayBuffer());
  if (buf.subarray(0, 4).toString("ascii") !== "glTF") {
    throw new Error(`hunyuan3d returned a non-GLB payload (magic "${buf.subarray(0, 4).toString("ascii")}")`);
  }

  const file = `${slug}-${ck.split("__")[1]}.glb`;
  fs.writeFileSync(path.join(MESH_DIR, file), buf);
  writeCache(ck, { file, bytes: buf.length, image: imageUrl });
  const seconds = (Date.now() - t0) / 1000;
  onLog?.(`mesh ${file} (${(buf.length / 1e6).toFixed(1)} MB) in ${seconds.toFixed(1)}s`);

  return { meshUrl: `/meshes/${file}`, localPath: path.join(MESH_DIR, file), bytes: buf.length, cached: false, conceptImageUrl: imageUrl, seconds };
}
