import { NextRequest } from "next/server";
import { runDemand } from "@/lib/exa";
import { runSupply } from "@/lib/apify";
import { runScoreAndDesign } from "@/lib/llm";
import { generateMesh } from "@/lib/fal3d";
import { printCheck } from "@/lib/printcheck";
import type { Market } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 800;

const enc = new TextEncoder();
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** gpt-4o sometimes rewords a genre label; never let that blank out the evidence quote. */
function matchGenre<T extends { name: string }>(genres: T[], label: string): T | undefined {
  const exact = genres.find((g) => g.name === label) ?? genres.find((g) => norm(g.name) === norm(label));
  if (exact) return exact;
  const words = label.toLowerCase().split(/\s+/).filter((w) => w.length > 3);
  return genres.find((g) => words.some((w) => g.name.toLowerCase().includes(w)));
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 28);

export async function POST(req: NextRequest) {
  const { category } = (await req.json()) as { category: string };
  const t0 = Date.now();

  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      const send = (obj: unknown) => {
        if (closed) return;
        controller.enqueue(enc.encode(`data: ${JSON.stringify(obj)}\n\n`));
      };
      // keepalive: long stages (mesh generation) leave minutes of silence, which browsers
      // treat as an idle connection and suspend. A comment frame every 2s keeps it hot.
      const heartbeat = setInterval(() => {
        if (closed) return;
        try { controller.enqueue(enc.encode(`: ping ${Date.now() - t0}\n\n`)); } catch { /* stream gone */ }
      }, 2000);
      const log = (msg: string) => send({ type: "log", msg, t: Date.now() - t0 });
      const stage = (id: string, status: string, detail?: string, ms?: number) =>
        send({ type: "stage", stage: id, status, detail, ms: ms ?? Date.now() - t0 });

      try {
        // ---------- Stage 1: DEMAND (Exa) ----------
        const s1 = Date.now();
        stage("demand", "running", "semantic search for unmet figurine wants");
        const demand = await runDemand(category);
        stage("demand", "done", `${demand.genres.length} genres from ${demand.sourcesScanned} sources`, Date.now() - s1);
        send({ type: "demand", data: demand });
        if (demand.filtered.length) log(`IP filter stripped: ${demand.filtered.slice(0, 8).join(", ")}${demand.filtered.length > 8 ? ` +${demand.filtered.length - 8} more` : ""}`);
        if (!demand.genres.length) throw new Error("Exa returned no usable style evidence for that category");

        // ---------- Stage 2: SUPPLY (Apify, async parallel, partials as they land) ----------
        const s2 = Date.now();
        const candidates = demand.genres.slice(0, 5);
        stage("supply", "running", `${candidates.length} Etsy scrapes in parallel`);
        const markets: Market[] = [];
        let landed = 0;
        await Promise.all(
          candidates.map(async (g) => {
            const m = await runSupply(g.name, log);
            markets.push(m);
            landed++;
            send({ type: "market", data: m });
            stage("supply", "running", `${landed}/${candidates.length} markets in`);
          })
        );
        const okCount = markets.filter((m) => m.status === "ok").length;
        stage("supply", "done", `${okCount}/${markets.length} scrapes returned data`, Date.now() - s2);

        // ---------- Stage 3: SCORE + DESIGN (OpenAI gpt-4o) ----------
        const s3 = Date.now();
        stage("design", "running", "gpt-4o scoring opportunity + designing originals");
        const design = await runScoreAndDesign(category, demand, markets);
        const concepts = (design.concepts ?? []).slice(0, 3);
        if (!concepts.length) throw new Error("gpt-4o returned no concepts");
        stage("design", "done", `${concepts.length} original concepts ranked`, Date.now() - s3);
        send({
          type: "concepts",
          data: concepts.map((c) => ({
            concept: c,
            market: markets.find((m) => m.genre === c.genre) ?? markets.find((m) => norm(m.genre) === norm(c.genre)) ?? { genre: c.genre, listingCount: null, priceMin: null, priceMedian: null, priceMax: null, reviewsTotal: null, ratedListings: 0, avgRating: null, sampled: 0, status: "error" },
            evidence: matchGenre(demand.genres, c.genre)?.evidence ?? [],
          })),
          ranked: design.ranked ?? [],
        });

        // ---------- Stage 4 + 5: GENERATE (fal.ai) then PRINT CHECK (trimesh), per card ----------
        const s4 = Date.now();
        stage("generate", "running", "3 text-to-3D jobs in parallel");
        stage("print", "queued", "waiting on meshes");
        let meshesDone = 0;
        let printsDone = 0;

        await Promise.all(
          concepts.map(async (c, i) => {
            try {
              const mesh = await generateMesh(c.threeDPrompt, slug(c.conceptName || c.genre), log);
              meshesDone++;
              send({ type: "mesh", index: i, meshUrl: mesh.meshUrl, cached: mesh.cached });
              stage("generate", meshesDone === concepts.length ? "done" : "running", `${meshesDone}/${concepts.length} meshes`, Date.now() - s4);

              const s5 = Date.now();
              stage("print", "running", `checking mesh ${meshesDone}`);
              const pc = await printCheck(mesh.localPath);
              printsDone++;
              const market = markets.find((m) => m.genre === c.genre) ?? markets.find((m) => norm(m.genre) === norm(c.genre));
              const basis = market?.priceMedian ?? c.suggestedPrice ?? null;
              const margin = basis !== null && !pc.error ? Number((basis - pc.materialCost).toFixed(2)) : null;
              send({ type: "print", index: i, print: pc, margin, marginBasis: market?.priceMedian != null ? "etsy median" : "suggested price" });
              stage("print", printsDone === concepts.length ? "done" : "running", `${printsDone}/${concepts.length} checked`, Date.now() - s5);
            } catch (e) {
              send({ type: "mesh_error", index: i, error: (e as Error).message });
              stage("generate", "error", (e as Error).message);
            }
          })
        );

        send({ type: "done", elapsed: Date.now() - t0 });
      } catch (e) {
        send({ type: "fatal", error: (e as Error).message });
      } finally {
        clearInterval(heartbeat);
        closed = true;
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" },
  });
}
