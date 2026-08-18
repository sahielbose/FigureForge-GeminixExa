import { computeEconomics, DEFAULT_COST } from "../lib/economics";
// Reproduce the researched worked example: 55.05g / 99.1min @ $19.99, FREE shipping.
// Research reported: fees $2.6939, COGS $11.8741, net $5.4220 (27.12%), breakeven $13.85, naive $18.61
const free = { ...DEFAULT_COST, buyerPaysShipping: false };
const e = computeEconomics(19.99, 55.05, 99.1, free);
console.log("FREE SHIPPING @ $19.99");
console.log("  fees   ", e.feesTotal.toFixed(4), "(expected 2.6939)");
console.log("  cogs   ", e.cogsTotal.toFixed(4), "(expected 11.8741)");
console.log("  net    ", e.netMargin.toFixed(4), `(${(e.netMarginPct*100).toFixed(2)}%)`, "(expected 5.4220 / 27.12%)");
console.log("  breakev", e.breakevenPrice.toFixed(2), "(expected ~13.85)");
console.log("  naive  ", e.naiveMargin.toFixed(2), "(expected 18.61)  <- old broken model");
const loss = computeEconomics(9.99, 55.05, 99.1, free);
console.log("\nFREE SHIPPING @ real market median $9.99");
console.log("  net    ", loss.netMargin.toFixed(2), `(${(loss.netMarginPct*100).toFixed(1)}%)`, "(expected -3.46 / -34.6%)");
const paid = computeEconomics(9.99, 55.05, 99.1, DEFAULT_COST);
console.log("\nBUYER PAYS SHIPPING @ $9.99 (our default)");
console.log("  net    ", paid.netMargin.toFixed(2), `(${(paid.netMarginPct*100).toFixed(1)}%)`, "(research: 3.29 / 18.7%)");
