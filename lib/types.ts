export type Evidence = { quote: string; url: string; title: string };

export type Genre = {
  name: string;          // aesthetic/form language only
  /** the short phrase a real buyer would type into Etsy. Long descriptive genre names
   *  ("paleontological reconstruction realism") are not buyer queries and return narrow
   *  fuzzy matches, which makes the resulting market data meaningless. */
  etsyQuery: string;
  mentions: number;      // how many distinct sources used this language
  evidence: Evidence[];  // 1-3 quotes
};

export type DemandResult = {
  query: string;
  genres: Genre[];
  filtered: string[];    // IP / named-character terms stripped, logged for the demo
  sourcesScanned: number;
  queries: string[];
};

export type Market = {
  genre: string;
  /** real Etsy market size for the keyword - NOT our scrape sample size */
  totalListings: number | null;
  /** price distribution over ORGANIC PHYSICAL listings only (promoted + digital excluded) */
  priceMin: number | null;
  priceP25: number | null;
  priceMedian: number | null;
  priceP75: number | null;
  priceMax: number | null;
  sampled: number;
  adsExcluded: number;
  digitalExcluded: number;
  distinctShops: number | null;
  /** live sales-velocity signals */
  cartsTotal: number | null;
  avgCarts: number | null;
  withCartsPct: number | null;
  recentSalesPct: number | null;
  bestsellerPct: number | null;
  /** incumbent entrenchment */
  medianShopReviews: number | null;
  avgShopRating: number | null;
  adDensityPct: number | null;
  status: "ok" | "partial" | "timeout" | "error";
  note?: string;
  sources: string[];
};

export type Concept = {
  genre: string;
  reasoning: string;
  conceptName: string;
  conceptDescription: string;
  hunyuanPrompt: string;
  listingTitle: string;
  listingDescription: string;
  tags: string[];
  suggestedPrice: number;
};

export type PrintCheck = {
  watertight: boolean;
  manifold: boolean;
  repaired: boolean;
  repairMethod?: string;
  volumeCm3: number;
  grams: number;
  materialCost: number;
  printMinutes: number;
  heightMm: number;
  faces: number;
  error?: string;
};

export type CardResult = {
  concept: Concept;
  market: Market | null;
  evidence: Evidence[];
  scored: import("./score").Scored | null;
  meshUrl: string | null;
  conceptImageUrl?: string | null;
  meshError?: string;
  print: PrintCheck | null;
  economics: import("./economics").Economics | null;
};
