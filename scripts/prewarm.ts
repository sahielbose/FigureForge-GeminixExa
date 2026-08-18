import "dotenv/config";
import { harvest } from "../lib/exa";
import { extractGenres, contextualize } from "../lib/contextualizer";
import { runSupply } from "../lib/apify";
import { opportunityScore, REFERENCE_PRINT, type Scored } from "../lib/score";
import { computeEconomics, DEFAULT_COST } from "../lib/economics";
import { generateMesh } from "../lib/hunyuan";
import { printCheck } from "../lib/printcheck";

/** Warms the disk cache for one demo input so a stage replay is instant and offline-safe. */
(async () => {
  const category = process.argv[2] ?? "desk creatures";
  const T = Date.now();
  console.log(`prewarming "${category}"…`);

  const h = await harvest(category);
  const ex = await extractGenres(h);
  console.log(`  demand+extract: ${ex.genres.length} genres, ${ex.counts.unmetWant} real wants (${ex.counts.commerce} shop pages rejected)`);

  const cands = ex.genres.slice(0, 5);
  const markets = await Promise.all(cands.map((g) => runSupply(g.name, g.etsyQuery)));
  console.log(`  supply: ${markets.filter((m) => m.status !== "error").length}/${markets.length} markets`);

  const scores = new Map<string, Scored>();
  for (const g of cands) {
    const m = markets.find((x) => x.genre === g.name)!;
    scores.set(g.name, opportunityScore({
      mentions: g.mentions, totalListings: m.totalListings, priceMedian: m.priceMedian,
      priceP25: m.priceP25, priceP75: m.priceP75, medianReviews: m.medianShopReviews,
      distinctShops: m.distinctShops, sampled: m.sampled,
      grams: REFERENCE_PRINT.grams, printMinutes: REFERENCE_PRINT.printMinutes,
    }));
  }

  const design = await contextualize(category, cands, markets, scores, 3);
  console.log(`  design: ${design.concepts.map((c) => c.conceptName).join(", ")}`);

  await Promise.all(design.concepts.slice(0, 3).map(async (c) => {
    const slug = (c.conceptName || c.genre).toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 28);
    const mesh = await generateMesh(c.hunyuanPrompt, slug, (m) => console.log("   ", m));
    const pc = await printCheck(mesh.localPath);
    const m = markets.find((x) => x.genre === c.genre);
    const price = m?.priceMedian ?? c.suggestedPrice;
    const e = pc.error ? null : computeEconomics(price, pc.grams, pc.printMinutes, DEFAULT_COST);
    console.log(`  ${c.conceptName}: ${pc.grams}g, watertight=${pc.watertight}, sell $${price} -> net ${e ? `$${e.netMargin} (${(e.netMarginPct*100).toFixed(1)}%)` : "n/a"}`);
  }));

  console.log(`prewarm complete in ${((Date.now() - T) / 1000).toFixed(1)}s — replay with FF_OFFLINE=1`);
})().catch((e) => { console.error("PREWARM FAILED:", e.message); process.exit(1); });
