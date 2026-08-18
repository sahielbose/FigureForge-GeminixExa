import "dotenv/config";
import { harvest } from "../lib/exa";
import { extractGenres, contextualize } from "../lib/contextualizer";
import { runSupply } from "../lib/apify";
import { opportunityScore, REFERENCE_PRINT, type Scored } from "../lib/score";

(async () => {
  const cat = process.argv[2] ?? "desk creatures";
  const T = Date.now();

  let t = Date.now();
  const h = await harvest(cat);
  console.log(`\n[1] EXA        ${h.passages.length} passages from ${h.fetched} results (${h.droppedCommerce} commerce dropped) ${((Date.now()-t)/1000).toFixed(1)}s`);
  console.log(`    IP filtered: ${h.droppedIp.slice(0,6).join(", ") || "none"}${h.droppedIp.length>6?` +${h.droppedIp.length-6}`:""}`);

  t = Date.now();
  const ex = await extractGenres(h);
  console.log(`\n[2] GEMINI     ${ex.genres.length} genres | wants=${ex.counts.unmetWant} buildLogs=${ex.counts.buildLog} commerce=${ex.counts.commerce} offTopic=${ex.counts.offTopic} | ${ex.droppedQuotes} quotes failed verification | ${((Date.now()-t)/1000).toFixed(1)}s`);
  for (const g of ex.genres.slice(0,5)) {
    console.log(`    · ${g.name} (${g.mentions} sources)  -> etsy: "${g.etsyQuery}"`);
    console.log(`      "${g.evidence[0].quote.slice(0,150)}"`);
    console.log(`      ${g.evidence[0].url}`);
  }

  t = Date.now();
  const cands = ex.genres.slice(0,5);
  const markets = await Promise.all(cands.map(g => runSupply(g.name, g.etsyQuery)));
  console.log(`\n[3] APIFY      ${((Date.now()-t)/1000).toFixed(1)}s`);
  for (const m of markets) {
    console.log(`    · ${m.genre.padEnd(26)} etsy=${String(m.totalListings ?? "?").padStart(6)} organic p25/med/p75=$${m.priceP25}/$${m.priceMedian}/$${m.priceP75} n=${m.sampled} (−${m.adsExcluded}ads −${m.digitalExcluded}dig) reviews=${m.medianShopReviews ?? "?"} [${m.status}]`);
  }

  const scores = new Map<string, Scored>();
  for (const g of cands) {
    const m = markets.find(x => x.genre === g.name)!;
    scores.set(g.name, opportunityScore({
      mentions: g.mentions, totalListings: m.totalListings, priceMedian: m.priceMedian, priceP25: m.priceP25, priceP75: m.priceP75,
      medianReviews: m.medianShopReviews, distinctShops: m.distinctShops, sampled: m.sampled,
      grams: REFERENCE_PRINT.grams, printMinutes: REFERENCE_PRINT.printMinutes,
    }));
  }
  console.log(`\n[4] SCORE (code, deterministic)`);
  for (const [g, s] of scores) {
    console.log(`    · ${g.padEnd(26)} ${String(s.score).padStart(5)}  cov=${s.weightCoverage}  ${s.gate ? `GATE: ${s.gate} (net ${(s.netPctP75!*100).toFixed(1)}%)` : s.parts.map(p=>`${p.name}=${p.value}`).join(" ")}`);
  }

  t = Date.now();
  const d = await contextualize(cat, cands, markets, scores, 3);
  console.log(`\n[5] GEMINI CONTEXTUALIZER  ${((Date.now()-t)/1000).toFixed(1)}s`);
  console.log(`    BRIEF: ${d.brief}`);
  for (const c of d.concepts) {
    console.log(`\n    · ${c.conceptName}  [${c.genre}]  $${c.suggestedPrice}`);
    console.log(`      ${c.reasoning}`);
    console.log(`      HUNYUAN: ${c.hunyuanPrompt}`);
    console.log(`      TAGS: ${c.tags.join(", ")}`);
  }
  console.log(`\nTOTAL ${((Date.now()-T)/1000).toFixed(1)}s`);
})().catch(e => { console.error("\nPIPELINE FAILED:", e.message); process.exit(1); });
