import { NextRequest } from "next/server";
import { harvest } from "@/lib/exa";
import { extractGenres, contextualize } from "@/lib/contextualizer";
import { runSupply } from "@/lib/apify";
import { opportunityScore, REFERENCE_PRINT, type Scored } from "@/lib/score";
import { computeEconomics, DEFAULT_COST } from "@/lib/economics";
import { generateMesh } from "@/lib/hunyuan";
import { printCheck } from "@/lib/printcheck";
import type { Market } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 300;

const enc = new TextEncoder();
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 28);
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

export async function POST(req: NextRequest) {
  const { category } = (await req.json()) as { category: string };
  const t0 = Date.now();

  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      const send = (obj: unknown) => {
        if (closed) return;
        try { controller.enqueue(enc.encode(`data: ${JSON.stringify(obj)}\n\n`)); } catch { /* stream gone */ }
      };
      // long silent stages (mesh generation ran 188s once) look like an idle connection
      // to the browser, which then suspends the fetch. A comment frame keeps it hot.
      const heartbeat = setInterval(() => {
        if (closed) return;
        try { controller.enqueue(enc.encode(`: ping ${Date.now() - t0}\n\n`)); } catch { /* stream gone */ }
      }, 2000);

      const log = (msg: string) => send({ type: "log", msg, t: Date.now() - t0 });
      const stage = (id: string, status: string, detail?: string, ms?: number) =>
        send({ type: "stage", stage: id, status, detail, ms: ms ?? Date.now() - t0 });

      try {
        // ---------- 1. DEMAND (Exa) ----------
        let t = Date.now();
        stage("demand", "running", "5 semantic queries for unmet wants");
        const h = await harvest(category);
        stage("demand", "done", `${h.passages.length} passages from ${h.fetched} results`, Date.now() - t);
        send({ type: "harvest", data: { fetched: h.fetched, passages: h.passages.length, droppedCommerce: h.droppedCommerce, droppedIp: h.droppedIp, queries: h.queries } });
        if (!h.passages.length) throw new Error("Exa returned no usable passages for that category");

        // ---------- 2. EXTRACT (Gemini classifies want vs build-log vs commerce) ----------
        t = Date.now();
        stage("extract", "running", "Gemini separating real wants from build logs");
        const ex = await extractGenres(h);
        stage("extract", "done", `${ex.genres.length} genres · ${ex.counts.unmetWant} real wants, ${ex.counts.buildLog} build logs rejected`, Date.now() - t);
        send({ type: "extract", data: { genres: ex.genres, counts: ex.counts, droppedQuotes: ex.droppedQuotes } });
        if (!ex.genres.length) throw new Error("No genuine unmet-want evidence survived classification");

        // ---------- 3. SUPPLY (Apify, parallel, partials as they land) ----------
        t = Date.now();
        const candidates = ex.genres.slice(0, 5);
        stage("supply", "running", `${candidates.length} genres · 2 Etsy actors each`);
        const markets: Market[] = [];
        let landed = 0;
        await Promise.all(candidates.map(async (g) => {
          const m = await runSupply(g.name, g.etsyQuery, log);
          markets.push(m);
          landed++;
          send({ type: "market", data: m });
          stage("supply", "running", `${landed}/${candidates.length} markets in`);
        }));
        const ok = markets.filter((m) => m.status === "ok" || m.status === "partial").length;
        stage("supply", "done", `${ok}/${markets.length} markets · ads + digital excluded`, Date.now() - t);

        // ---------- 4. SCORE (deterministic, in code) ----------
        t = Date.now();
        stage("score", "running", "deterministic opportunity scoring");
        const scores = new Map<string, Scored>();
        for (const g of candidates) {
          const m = markets.find((x) => x.genre === g.name);
          scores.set(g.name, opportunityScore({
            mentions: g.mentions,
            totalListings: m?.totalListings ?? null,
            priceMedian: m?.priceMedian ?? null,
            priceP25: m?.priceP25 ?? null,
            priceP75: m?.priceP75 ?? null,
            medianReviews: m?.medianShopReviews ?? null,
            distinctShops: m?.distinctShops ?? null,
            sampled: m?.sampled ?? 0,
            grams: REFERENCE_PRINT.grams,
            printMinutes: REFERENCE_PRINT.printMinutes,
          }));
        }
        const gated = [...scores.values()].filter((s) => s.gate).length;
        stage("score", "done", `${scores.size} scored${gated ? `, ${gated} gated on margin` : ""}`, Date.now() - t);
        send({ type: "scores", data: Array.from(scores.entries()).map(([genre, s]) => ({ genre, ...s })) });

        // ---------- 5. DESIGN (Gemini contextualises everything -> Hunyuan prompts) ----------
        t = Date.now();
        stage("design", "running", "Gemini condensing research into concepts");
        const design = await contextualize(category, candidates, markets, scores, 3);
        const concepts = design.concepts.slice(0, 3);
        if (!concepts.length) throw new Error("Gemini returned no concepts");
        stage("design", "done", `${concepts.length} original concepts`, Date.now() - t);

        const matchMarket = (label: string) =>
          markets.find((m) => m.genre === label) ?? markets.find((m) => norm(m.genre) === norm(label));
        const matchGenre = (label: string) =>
          candidates.find((g) => g.name === label) ?? candidates.find((g) => norm(g.name) === norm(label));

        send({
          type: "concepts",
          brief: design.brief,
          data: concepts.map((c) => ({
            concept: c,
            market: matchMarket(c.genre) ?? null,
            evidence: matchGenre(c.genre)?.evidence ?? [],
            scored: scores.get(matchGenre(c.genre)?.name ?? c.genre) ?? null,
          })),
        });

        // ---------- 6 + 7. GENERATE (Hunyuan) then PRINT CHECK (trimesh + economics) ----------
        t = Date.now();
        stage("generate", "running", "flux -> Hunyuan3D, 3 in parallel");
        stage("print", "queued", "waiting on meshes");
        let meshes = 0, prints = 0;

        await Promise.all(concepts.map(async (c, i) => {
          try {
            const mesh = await generateMesh(c.hunyuanPrompt, slug(c.conceptName || c.genre), log);
            meshes++;
            send({ type: "mesh", index: i, meshUrl: mesh.meshUrl, conceptImageUrl: mesh.conceptImageUrl, cached: mesh.cached });
            stage("generate", meshes === concepts.length ? "done" : "running", `${meshes}/${concepts.length} meshes`, Date.now() - t);

            const ts = Date.now();
            stage("print", "running", `checking mesh ${meshes}`);
            const pc = await printCheck(mesh.localPath, mesh.meshUrl);
            const m = matchMarket(c.genre);
            // price at the organic median when we have one, else the model's suggestion
            const price = m?.priceMedian ?? c.suggestedPrice;
            const econ = pc.error ? null : computeEconomics(price, pc.grams, pc.printMinutes, DEFAULT_COST);
            prints++;
            send({ type: "print", index: i, print: pc, economics: econ, priceBasis: m?.priceMedian != null ? "etsy organic median" : "suggested" });
            stage("print", prints === concepts.length ? "done" : "running", `${prints}/${concepts.length} costed`, Date.now() - ts);
          } catch (e) {
            send({ type: "mesh_error", index: i, error: (e as Error).message });
            stage("generate", "error", (e as Error).message);
          }
        }));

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
