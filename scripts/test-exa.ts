import "dotenv/config";
import { runDemand } from "../lib/exa";
const cat = process.argv[2] ?? "desk creatures";
runDemand(cat).then((d) => {
  console.log(`scanned ${d.sourcesScanned} sources | filtered IP: ${d.filtered.length ? d.filtered.join(", ") : "none"}`);
  for (const g of d.genres) {
    console.log(`\n## ${g.name}  (${g.mentions} sources)`);
    for (const e of g.evidence) console.log(`   "${e.quote.slice(0, 180)}"\n   -> ${e.url}`);
  }
}).catch((e) => { console.error("EXA FAILED:", e.message); process.exit(1); });
