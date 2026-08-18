import fs from "fs";
import os from "os";
import path from "path";
import { keyFor, readCache, writeCache } from "./cache";

/** Stage 4 - text to 3D via Hunyuan3D.
 *
 *  Hunyuan3D is image-conditioned, so text reaches it in two hops:
 *    flux/schnell  (text -> 1024px image, ~2s)
 *    hunyuan3d/v2/turbo (image -> textured GLB, 25-190s observed - highly variable)
 *
 *  Storage: Vercel's serverless filesystem is read-only outside /tmp, and /tmp doesn't
 *  persist across invocations or serve publicly. Locally this writes straight into
 *  public/meshes like before; on Vercel it writes to /tmp (so printCheck, running in the
 *  SAME invocation right after, has a real file to read) and separately uploads to Vercel
 *  Blob for durable public serving to the browser. */

const FLUX = "https://fal.run/fal-ai/flux/schnell";
const HUNYUAN = "https://fal.run/fal-ai/hunyuan3d/v2/turbo";
const STEP_TIMEOUT_MS = 240_000; // fal latency is highly variable: 28s observed, 190s also observed

const ON_VERCEL = !!process.env.VERCEL;
const LOCAL_MESH_DIR = path.join(process.cwd(), "public", "meshes");
const TMP_MESH_DIR = path.join(os.tmpdir(), "meshes");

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
  /** public URL the browser fetches - a Blob URL on Vercel, /meshes/... locally */
  meshUrl: string;
  /** a real local filesystem path readable within THIS invocation, for printCheck */
  localPath: string;
  bytes: number;
  cached: boolean;
  conceptImageUrl: string | null;
  seconds: number;
};

type CacheEntry = { file: string; bytes: number; image: string | null; meshUrl?: string };

async function persist(buf: Buffer, file: string): Promise<{ meshUrl: string; localPath: string }> {
  if (ON_VERCEL) {
    if (!fs.existsSync(TMP_MESH_DIR)) fs.mkdirSync(TMP_MESH_DIR, { recursive: true });
    const localPath = path.join(TMP_MESH_DIR, file);
    fs.writeFileSync(localPath, buf);
    const { put } = await import("@vercel/blob");
    const blob = await put(`meshes/${file}`, buf, {
      access: "public",
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: "model/gltf-binary",
    });
    return { meshUrl: blob.url, localPath };
  }
  if (!fs.existsSync(LOCAL_MESH_DIR)) fs.mkdirSync(LOCAL_MESH_DIR, { recursive: true });
  const localPath = path.join(LOCAL_MESH_DIR, file);
  fs.writeFileSync(localPath, buf);
  return { meshUrl: `/meshes/${file}`, localPath };
}

/** On a cache hit on Vercel, the /tmp file from the original invocation is long gone -
 *  re-download the durable Blob copy so printCheck has a real file in THIS invocation. */
async function ensureLocalCopy(meshUrl: string, file: string): Promise<string> {
  if (!ON_VERCEL) return path.join(LOCAL_MESH_DIR, file);
  if (!fs.existsSync(TMP_MESH_DIR)) fs.mkdirSync(TMP_MESH_DIR, { recursive: true });
  const localPath = path.join(TMP_MESH_DIR, file);
  if (!fs.existsSync(localPath)) {
    const res = await fetch(meshUrl);
    if (!res.ok) throw new Error(`re-fetching cached mesh ${meshUrl} failed: ${res.status}`);
    fs.writeFileSync(localPath, Buffer.from(await res.arrayBuffer()));
  }
  return localPath;
}

export async function generateMesh(prompt: string, slug: string, onLog?: (m: string) => void): Promise<MeshResult> {
  const ck = keyFor("mesh-hunyuan", prompt);
  const hit = await readCache<CacheEntry>(ck);
  if (hit && (ON_VERCEL || fs.existsSync(path.join(LOCAL_MESH_DIR, hit.file)))) {
    onLog?.(`mesh cache hit ${hit.file}`);
    const meshUrl = hit.meshUrl ?? `/meshes/${hit.file}`;
    const localPath = await ensureLocalCopy(meshUrl, hit.file);
    return { meshUrl, localPath, bytes: hit.bytes, cached: true, conceptImageUrl: hit.image, seconds: 0 };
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
  const meshFileUrl = mesh.model_mesh?.url;
  if (!meshFileUrl) throw new Error("hunyuan3d returned no model_mesh.url");

  const bin = await fetch(meshFileUrl);
  if (!bin.ok) throw new Error(`mesh download ${bin.status}`);
  const buf = Buffer.from(await bin.arrayBuffer());
  if (buf.subarray(0, 4).toString("ascii") !== "glTF") {
    throw new Error(`hunyuan3d returned a non-GLB payload (magic "${buf.subarray(0, 4).toString("ascii")}")`);
  }

  const file = `${slug}-${ck.split("__")[1]}.glb`;
  const { meshUrl, localPath } = await persist(buf, file);
  await writeCache(ck, { file, bytes: buf.length, image: imageUrl, meshUrl });
  const seconds = (Date.now() - t0) / 1000;
  onLog?.(`mesh ${file} (${(buf.length / 1e6).toFixed(1)} MB) in ${seconds.toFixed(1)}s`);

  return { meshUrl, localPath, bytes: buf.length, cached: false, conceptImageUrl: imageUrl, seconds };
}
