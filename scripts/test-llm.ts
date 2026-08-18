import "dotenv/config";
import { runDemand } from "../lib/exa";
import { runSupply } from "../lib/apify";
import { runScoreAndDesign } from "../lib/llm";
(async () => {
  const cat = process.argv[2] ?? "desk creatures";
  const d = await runDemand(cat);
  const markets = await Promise.all(d.genres.slice(0, 5).map((g) => runSupply(g.name, (m) => console.log("  ", m))));
  const r = await runScoreAndDesign(cat, d, markets);
  console.log("via:", r.via);
  for (const c of r.concepts) console.log(`\n#${c.genre} ${Math.round(c.opportunityScore)} | ${c.conceptName}\n  price $${c.suggestedPrice}\n  3D: ${c.threeDPrompt}\n  tags: ${c.tags?.join(", ")}`);
})().catch((e) => { console.error("STAGE FAILED:", e.message); process.exit(1); });
