import { opportunityScore } from "../lib/score";
import { DEFAULT_COST } from "../lib/economics";

const free = { ...DEFAULT_COST, buyerPaysShipping: false };
// Research's audit demo: mentions=3, shops 38/40, IQR/med >= 2.0, reviews 188
const base = { mentions: 3, priceMedian: 12.99, priceP25: 7.54, priceP75: 36.62,
               distinctShops: 38, sampled: 40, grams: 55.05, printMinutes: 99.1 };

const noRev = opportunityScore({ ...base, medianReviews: null }, free);
console.log("WITHOUT review data -> score", noRev.score, "coverage", noRev.weightCoverage, "(expected 72.6 / 0.85)");
console.log("  ", noRev.parts.map(p => `${p.name}=${p.value}(w${p.weight})`).join(" "));

const withRev = opportunityScore({ ...base, medianReviews: 188 }, free);
console.log("WITH review data    -> score", withRev.score, "coverage", withRev.weightCoverage, "(expected 64.1 / 1.00)");
console.log("  ", withRev.parts.map(p => `${p.name}=${p.value}(w${p.weight})`).join(" "));

// Gate: a genre whose p75 is the REAL 75mm market median of $9.99
const gated = opportunityScore({ ...base, priceP75: 9.99, medianReviews: 188 }, free);
console.log("GATE @ p75=$9.99    -> score", gated.score, "gate:", gated.gate, "netPct", gated.netPctP75?.toFixed(4), "(expected 0 / -0.3459)");
