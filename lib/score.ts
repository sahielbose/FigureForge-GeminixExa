/** Opportunity scoring. Deterministic, auditable, computed in code - NOT by an LLM.
 *  Every score ships with the parts that produced it and the weight coverage, because
 *  a 72.6 at 0.85 coverage is a materially different claim from a 64.1 at 1.00. */

import { computeEconomics, DEFAULT_COST, type CostConfig } from "./economics";

export const SCORE_VERSION = "score-1.1.0";

/** Pinned so historical scores stay reproducible. Never tune these per-run. */
/** v1.1.0 adds `saturation`. The prior version omitted it because Etsy's own search page does not
 *  expose a result count - but yumitori/etsy-keyword-tool does, cross-corroborated to 0.02% by a
 *  second independent actor, and it discriminates 27x across real buyer queries (7,209 - 196,419).
 *  Saturation is the denominator the whole opportunity idea rests on, so it earns real weight. */
export const WEIGHTS = { demand: 0.25, margin: 0.25, saturation: 0.20, entrench: 0.15, dispersion: 0.10, supply: 0.05 } as const;
export const CAPS = { mentions: 12, dispersion: 2.0, reviews: 500, saturation: 200_000 } as const;
const MARGIN_TARGET = 0.35;

/** Scoring compares NICHES, not specific meshes, so the margin term uses one reference unit
 *  for every genre. Calibrated from observed generations (~50g / 90min for a 75mm figurine).
 *  Each card still shows the real economics of its own mesh. */
export const REFERENCE_PRINT = { grams: 50, printMinutes: 90 } as const;

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
/** log-compressed: the 2nd corroborating source matters far more than the 12th */
const logn = (v: number, cap: number) => clamp(Math.log1p(Math.max(0, v)) / Math.log1p(cap), 0, 1);

export type Signals = {
  mentions: number;              // distinct source URLs expressing the want
  priceMedian: number | null;
  priceP25: number | null;
  priceP75: number | null;
  totalListings: number | null;  // real competing-listing count for the buyer query
  medianReviews: number | null;  // incumbent entrenchment; omitted entirely when unknown
  distinctShops: number | null;
  sampled: number;
  grams: number;
  printMinutes: number;
};

export type ScorePart = { name: string; weight: number; value: number };

export type Scored = {
  score: number;
  gate: string | null;
  netPctP75: number | null;
  weightCoverage: number;
  parts: ScorePart[];
  version: string;
};

/**
 * score = 100 * sum(weight_i * value_i) / sum(weight_i over AVAILABLE terms)
 *
 * Weights renormalize over the terms we actually have. We never substitute a default
 * for a missing signal - that is exactly the bug that made saturation meaningless.
 */
export function opportunityScore(s: Signals, cfg: CostConfig = DEFAULT_COST): Scored {
  const parts: ScorePart[] = [];

  // Hard economic gate: an unprofitable niche is not an opportunity, whatever demand says.
  let netPctP75: number | null = null;
  if (s.priceP75 != null && s.priceP75 > 0) {
    netPctP75 = computeEconomics(s.priceP75, s.grams, s.printMinutes, cfg).netMarginPct;
    if (netPctP75 <= 0) {
      return { score: 0, gate: "negative margin at p75", netPctP75, weightCoverage: 0, parts: [], version: SCORE_VERSION };
    }
  }

  parts.push({ name: "demand", weight: WEIGHTS.demand, value: logn(s.mentions, CAPS.mentions) });

  if (netPctP75 != null) {
    parts.push({ name: "margin", weight: WEIGHTS.margin, value: clamp(netPctP75 / MARGIN_TARGET, 0, 1) });
  }

  if (s.totalListings != null && s.totalListings >= 0) {
    parts.push({ name: "saturation", weight: WEIGHTS.saturation, value: 1 - logn(s.totalListings, CAPS.saturation) });
  }

  if (s.priceMedian != null && s.priceMedian > 0 && s.priceP25 != null && s.priceP75 != null) {
    const iqrOverMedian = (s.priceP75 - s.priceP25) / s.priceMedian;
    parts.push({ name: "dispersion", weight: WEIGHTS.dispersion, value: clamp(iqrOverMedian / CAPS.dispersion, 0, 1) });
  }

  if (s.medianReviews != null) {
    parts.push({ name: "entrench", weight: WEIGHTS.entrench, value: 1 - logn(s.medianReviews, CAPS.reviews) });
  }

  if (s.sampled > 0 && s.distinctShops != null) {
    parts.push({ name: "supply", weight: WEIGHTS.supply, value: 1 - clamp(s.distinctShops / s.sampled, 0, 1) });
  }

  const wsum = parts.reduce((a, p) => a + p.weight, 0);
  if (wsum === 0) return { score: 0, gate: "no usable signals", netPctP75, weightCoverage: 0, parts: [], version: SCORE_VERSION };

  const raw = parts.reduce((a, p) => a + p.weight * p.value, 0) / wsum;
  return {
    score: Number((100 * raw).toFixed(1)),
    gate: null,
    netPctP75,
    weightCoverage: Number(wsum.toFixed(2)),
    parts: parts.map((p) => ({ ...p, value: Number(p.value.toFixed(3)) })),
    version: SCORE_VERSION,
  };
}
