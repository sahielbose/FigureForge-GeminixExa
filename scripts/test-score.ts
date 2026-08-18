import { opportunityScore } from "../lib/score";
import { DEFAULT_COST } from "../lib/economics";
const free = { ...DEFAULT_COST, buyerPaysShipping: false };
const base = { mentions: 3, priceMedian: 25, priceP25: 18.99, priceP75: 37.84, medianReviews: 284,
               distinctShops: 20, sampled: 22, grams: 50, printMinutes: 90 };

console.log("--- saturation must discriminate (same genre, different competition) ---");
for (const n of [7209, 46696, 196419]) {
  const r = opportunityScore({ ...base, totalListings: n }, free);
  console.log(`  ${String(n).padStart(7)} listings -> ${String(r.score).padStart(5)}  sat=${r.parts.find(p=>p.name==="saturation")!.value}`);
}
console.log("\n--- weight renormalization when signals are missing ---");
const full = opportunityScore({ ...base, totalListings: 7209 }, free);
const thin = opportunityScore({ ...base, totalListings: null, medianReviews: null }, free);
console.log(`  all signals    -> ${full.score} coverage ${full.weightCoverage} (${full.parts.length} terms)`);
console.log(`  missing 2      -> ${thin.score} coverage ${thin.weightCoverage} (${thin.parts.length} terms)`);
console.log("\n--- hard economic gate: p75 below breakeven ---");
const gated = opportunityScore({ ...base, totalListings: 7209, priceP75: 9.99 }, free);
console.log(`  p75 $9.99      -> ${gated.score} gate="${gated.gate}" net=${(gated.netPctP75!*100).toFixed(1)}%`);
const ok = full.score > opportunityScore({ ...base, totalListings: 196419 }, free).score;
console.log(`\nMONOTONIC (less competition scores higher): ${ok ? "PASS" : "FAIL"}`);
