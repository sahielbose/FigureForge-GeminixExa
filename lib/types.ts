export type Evidence = { quote: string; url: string; title: string };

export type Genre = {
  name: string;          // aesthetic/form language only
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
  listingCount: number | null;
  priceMin: number | null;
  priceMedian: number | null;
  priceMax: number | null;
  reviewsTotal: number | null;
  ratedListings: number;
  avgRating: number | null;
  sampled: number;
  status: "ok" | "timeout" | "error";
  note?: string;
};

export type Concept = {
  genre: string;
  opportunityScore: number;
  reasoning: string;
  conceptName: string;
  conceptDescription: string;
  threeDPrompt: string;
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
  market: Market;
  evidence: Evidence[];
  meshUrl: string | null;
  meshError?: string;
  print: PrintCheck | null;
  margin: number | null;
};
