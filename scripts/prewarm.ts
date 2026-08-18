import "dotenv/config";
import { runDemand } from "../lib/exa";
import { runSupply } from "../lib/apify";
import { runScoreAndDesign } from "../lib/llm";
import { generateMesh } from "../lib/fal3d";
import { printCheck } from "../lib/printcheck";

/** Pre-warms the on-disk cache for one demo input so stage replay is instant and offline-safe. */
(async () => {
  const category = process.argv[2] ?? "desk creatures";
  const t = Date.now();
  console.log(`prewarming "${category}"…`);

  const demand = await runDemand(category);
  console.log(`  demand: ${demand.genres.length} genres / ${demand.sourcesScanned} sources`);

  const markets = await Promise.all(demand.genres.slice(0, 5).map((g) => runSupply(g.name)));
  console.log(`  supply: ${markets.filter((m) => m.status === "ok").length}/${markets.length} scrapes ok`);

  const design = await runScoreAndDesign(category, demand, markets);
  const concepts = design.concepts.slice(0, 3);
  console.log(`  design: ${concepts.map((c) => c.conceptName).join(", ")} (via ${design.via})`);

  await Promise.all(
    concepts.map(async (c) => {
      const slug = (c.conceptName || c.genre).toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 28);
      const mesh = await generateMesh(c.threeDPrompt, slug, (m) => console.log("   ", m));
      const pc = await printCheck(mesh.localPath);
      console.log(`  ${c.conceptName}: ${pc.grams}g / $${pc.materialCost} / watertight=${pc.watertight}`);
    })
  );

  console.log(`prewarm complete in ${((Date.now() - t) / 1000).toFixed(1)}s — replay with FF_OFFLINE=1`);
})().catch((e) => { console.error("PREWARM FAILED:", e.message); process.exit(1); });
