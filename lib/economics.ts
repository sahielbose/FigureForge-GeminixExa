/** Real unit economics for a 3D-printed figurine sold on Etsy.
 *  Replaces the old "median price minus filament" model, which overstated margin by ~3.4x
 *  because filament is only the SIXTH most important cost term.
 *
 *  Fee rates verified against Etsy's Fees & Payments Policy (US seller, USD).
 *  Cost assumptions are flagged in ASSUMPTIONS below and are user-configurable -
 *  postage and labour dominate, so neither may be silently hardcoded away. */

export const SCORE_VERSION = "econ-1.0.0";

export type CostConfig = {
  costPerGram: number;
  wasteFactor: number;
  failureRate: number;
  printerKw: number;
  kwhPrice: number;
  printerPrice: number;
  printerLifeHours: number;
  maintPerHour: number;
  postProcessMin: number;
  laborRate: number;
  packaging: number;
  postage: number;
  buyerPaysShipping: boolean;
  salesTaxRate: number;
  attrRate: number;
  sellThrough: number;
  lifetimeSales: number;
  optedOutOffsite: boolean;
  regulatoryRate: number;
};

/** Which of these are measured vs assumed. Surfaced in the UI so no number pretends to be a fact. */
export const ASSUMPTIONS: Record<string, "verified" | "assumed" | "partial"> = {
  listingFee: "verified",
  transactionFee: "verified",
  processingFee: "verified",
  offsiteAdsFee: "verified",
  regulatoryFee: "verified",
  kwhPrice: "verified",      // EIA Electric Power Monthly, US avg residential, May 2026
  postage: "partial",        // USPS July 2026 structural change verified; dollar figure blended from secondary sources
  costPerGram: "assumed",
  wasteFactor: "assumed",
  failureRate: "assumed",    // 5-10% community claim, no primary dataset found
  printerKw: "assumed",
  printerPrice: "assumed",
  postProcessMin: "assumed",
  laborRate: "assumed",
  packaging: "assumed",
};

export const DEFAULT_COST: CostConfig = {
  costPerGram: 0.025,
  wasteFactor: 0.08,
  failureRate: 0.07,
  printerKw: 0.10,
  kwhPrice: 0.1844,
  printerPrice: 400,
  printerLifeHours: 4000,
  maintPerHour: 0.02,
  postProcessMin: 6,
  laborRate: 20,
  packaging: 0.43,
  postage: 7.60,
  // Etsy small-goods reality: at US postage a free-shipping 75mm figurine loses money
  // at the real $9.99 market median. Buyer-pays-shipping is the default because postage
  // leaves COGS entirely while Etsy only claws back ~9.5% of the added shipping revenue.
  buyerPaysShipping: true,
  salesTaxRate: 0.075,
  attrRate: 0.10,
  sellThrough: 1,
  lifetimeSales: 0,
  // conservative: assume the seller participates in offsite ads. Opting out is legal below
  // $10k lifetime sales, but assuming it flatters margin, so it must be an explicit choice.
  optedOutOffsite: false,
  regulatoryRate: 0,
};

export type Breakdown = { label: string; amount: number; kind: "fee" | "cogs" };

export type Economics = {
  price: number;
  shippingCharged: number;
  revenue: number;
  fees: Breakdown[];
  cogs: Breakdown[];
  feesTotal: number;
  cogsTotal: number;
  netMargin: number;
  netMarginPct: number;
  breakevenPrice: number;
  naiveMargin: number;      // what the old model claimed, kept to show the delta
  version: string;
};

function round(n: number): number {
  return Math.round(n * 1e4) / 1e4;
}

export function computeEconomics(price: number, grams: number, printMinutes: number, cfg: CostConfig = DEFAULT_COST): Economics {
  const shippingCharged = cfg.buyerPaysShipping ? cfg.postage : 0;
  const revenue = price + shippingCharged;
  const tax = cfg.salesTaxRate * revenue;

  // ---- Etsy fees ----
  const fListing = 0.2 / Math.max(cfg.sellThrough, 0.0001);
  const fTransaction = 0.065 * revenue;                       // US: excludes sales tax
  const fProcessing = 0.03 * (revenue + tax) + 0.25;          // wider base: includes tax AND shipping
  const offsiteRate = cfg.lifetimeSales >= 10000 ? 0.12 : 0.15;
  const offsiteFull = Math.min(offsiteRate * revenue, 100);
  const canOptOut = cfg.optedOutOffsite && cfg.lifetimeSales < 10000;
  const fOffsite = canOptOut ? 0 : offsiteFull * cfg.attrRate; // expected value, not worst case
  const fRegulatory = cfg.regulatoryRate * revenue;

  const fees: Breakdown[] = [
    { label: "listing", amount: round(fListing), kind: "fee" },
    { label: "transaction 6.5%", amount: round(fTransaction), kind: "fee" },
    { label: "processing 3% + $0.25", amount: round(fProcessing), kind: "fee" },
    { label: canOptOut ? "offsite ads (opted out)" : `offsite ads (EV @${Math.round(cfg.attrRate * 100)}%)`, amount: round(fOffsite), kind: "fee" },
  ];
  if (fRegulatory > 0) fees.push({ label: "regulatory", amount: round(fRegulatory), kind: "fee" });

  // ---- COGS ----
  const cFilament = grams * (1 + cfg.wasteFactor) * cfg.costPerGram;
  const hours = printMinutes / 60;
  const cElectric = hours * cfg.printerKw * cfg.kwhPrice;
  const cAmort = hours * (cfg.printerPrice / cfg.printerLifeHours);
  const cMaint = hours * cfg.maintPerHour;
  const machineCost = cFilament + cElectric + cAmort + cMaint;
  // a failed print burns machine cost but yields nothing; you do not pack or post it
  const machineNet = machineCost / (1 - cfg.failureRate);
  const cLabor = (cfg.postProcessMin / 60) * cfg.laborRate;

  const cogs: Breakdown[] = [
    { label: "filament", amount: round(cFilament), kind: "cogs" },
    { label: "electricity", amount: round(cElectric), kind: "cogs" },
    { label: "machine amortization", amount: round(cAmort), kind: "cogs" },
    { label: "maintenance", amount: round(cMaint), kind: "cogs" },
    { label: `failure uplift (${Math.round(cfg.failureRate * 100)}%)`, amount: round(machineNet - machineCost), kind: "cogs" },
    { label: `labor (${cfg.postProcessMin}min @ $${cfg.laborRate}/h)`, amount: round(cLabor), kind: "cogs" },
    { label: "packaging", amount: round(cfg.packaging), kind: "cogs" },
    { label: "postage", amount: round(cfg.postage), kind: "cogs" },
  ];

  const feesTotal = fees.reduce((a, b) => a + b.amount, 0);
  const cogsTotal = machineNet + cLabor + cfg.packaging + cfg.postage;
  const netMargin = revenue - feesTotal - cogsTotal;

  return {
    price,
    shippingCharged: round(shippingCharged),
    revenue: round(revenue),
    fees,
    cogs,
    feesTotal: round(feesTotal),
    cogsTotal: round(cogsTotal),
    netMargin: round(netMargin),
    netMarginPct: revenue > 0 ? round(netMargin / revenue) : 0,
    breakevenPrice: round(solveBreakeven(grams, printMinutes, cfg)),
    naiveMargin: round(price - grams * cfg.costPerGram), // the old model: filament only, no waste
    version: SCORE_VERSION,
  };
}

/** Numeric breakeven: robust across free-shipping and buyer-pays configurations. */
function solveBreakeven(grams: number, printMinutes: number, cfg: CostConfig): number {
  let lo = 0, hi = 500;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    const n = computeEconomicsRaw(mid, grams, printMinutes, cfg);
    if (n > 0) hi = mid; else lo = mid;
  }
  return hi;
}

function computeEconomicsRaw(price: number, grams: number, printMinutes: number, cfg: CostConfig): number {
  const shippingCharged = cfg.buyerPaysShipping ? cfg.postage : 0;
  const revenue = price + shippingCharged;
  const tax = cfg.salesTaxRate * revenue;
  const offsiteRate = cfg.lifetimeSales >= 10000 ? 0.12 : 0.15;
  const canOptOut = cfg.optedOutOffsite && cfg.lifetimeSales < 10000;
  const feesTotal =
    0.2 / Math.max(cfg.sellThrough, 0.0001) +
    0.065 * revenue +
    (0.03 * (revenue + tax) + 0.25) +
    (canOptOut ? 0 : Math.min(offsiteRate * revenue, 100) * cfg.attrRate) +
    cfg.regulatoryRate * revenue;
  const hours = printMinutes / 60;
  const machineCost =
    grams * (1 + cfg.wasteFactor) * cfg.costPerGram +
    hours * cfg.printerKw * cfg.kwhPrice +
    hours * (cfg.printerPrice / cfg.printerLifeHours) +
    hours * cfg.maintPerHour;
  const cogsTotal = machineCost / (1 - cfg.failureRate) + (cfg.postProcessMin / 60) * cfg.laborRate + cfg.packaging + cfg.postage;
  return revenue - feesTotal - cogsTotal;
}
