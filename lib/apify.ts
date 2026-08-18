import type { Market } from "./types";
import { keyFor, readCache, writeCache } from "./cache";

const ACTOR = "automation-lab~etsy-scraper";
const API = "https://api.apify.com/v2";
const HARD_TIMEOUT_MS = 60_000; // per actor, per spec

function token(): string {
  const t = process.env.APIFY_API_TOKEN;
  if (!t) throw new Error("APIFY_API_TOKEN missing from .env.local");
  return t;
}

function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const m = v.replace(/[, ]/g, "").match(/-?\d+(\.\d+)?/);
    if (m) return Number(m[0]);
  }
  return null;
}

type Item = Record<string, unknown>;

function priceOf(it: Item): number | null {
  const p = it.price ?? it.priceValue ?? it.currentPrice ?? it.salePrice;
  if (p && typeof p === "object") {
    const o = p as Record<string, unknown>;
    return num(o.amount ?? o.value ?? o.current ?? o.raw);
  }
  return num(p);
}

function reviewsOf(it: Item): number | null {
  return num(it.sellerReviewCount ?? it.reviewsCount ?? it.numReviews ?? it.reviews ?? it.sellerSales ?? it.inCartCount);
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function summarize(genre: string, items: Item[]): Market {
  const prices = items.map(priceOf).filter((p): p is number => p !== null && p > 0 && p < 2000);
  const reviews = items.map(reviewsOf).filter((r): r is number => r !== null);
  const ratings = items.map((it) => num(it.rating)).filter((r): r is number => r !== null && r > 0);
  return {
    genre,
    listingCount: items.length,
    priceMin: prices.length ? Math.min(...prices) : null,
    priceMedian: prices.length ? Number(median(prices).toFixed(2)) : null,
    priceMax: prices.length ? Math.max(...prices) : null,
    reviewsTotal: reviews.length ? reviews.reduce((a, b) => a + b, 0) : null,
    ratedListings: ratings.length,
    avgRating: ratings.length ? Number((ratings.reduce((a, b) => a + b, 0) / ratings.length).toFixed(2)) : null,
    sampled: prices.length,
    status: "ok",
  };
}

/** Stage 2 - Etsy supply for one genre. Async run + poll, hard 60s cap, graceful degradation. */
export async function runSupply(genre: string, onLog?: (m: string) => void): Promise<Market> {
  const query = `${genre} figurine`;
  const ck = keyFor("apify", { query, v: 1 });
  const hit = readCache<Market>(ck);
  if (hit) return hit;
  if (process.env.FF_OFFLINE === "1") {
    return { genre, listingCount: null, priceMin: null, priceMedian: null, priceMax: null, reviewsTotal: null, ratedListings: 0, avgRating: null, sampled: 0, status: "error", note: "offline cache miss" };
  }

  const started = Date.now();
  try {
    const startRes = await fetch(`${API}/acts/${ACTOR}/runs?timeout=90&memory=1024`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/json" },
      body: JSON.stringify({ searchQuery: query, maxItems: 40, sort: "most_relevant", currency: "USD", excludeDigitalDownloads: true, enrichListingDetails: true }),
    });
    if (!startRes.ok) throw new Error(`apify start ${startRes.status}: ${(await startRes.text()).slice(0, 200)}`);
    const { data } = (await startRes.json()) as { data: { id: string; defaultDatasetId: string } };
    onLog?.(`apify run ${data.id} for "${query}"`);

    let status = "READY";
    while (Date.now() - started < HARD_TIMEOUT_MS) {
      await new Promise((r) => setTimeout(r, 3000));
      const st = await fetch(`${API}/actor-runs/${data.id}`, { headers: { Authorization: `Bearer ${token()}` } });
      const sj = (await st.json()) as { data: { status: string } };
      status = sj.data.status;
      if (["SUCCEEDED", "FAILED", "ABORTED", "TIMED-OUT"].includes(status)) break;
    }

    const ds = await fetch(`${API}/datasets/${data.defaultDatasetId}/items?clean=true&limit=60`, {
      headers: { Authorization: `Bearer ${token()}` },
    });
    const items = ds.ok ? ((await ds.json()) as Item[]) : [];

    if (!["SUCCEEDED"].includes(status) && items.length === 0) {
      // hard timeout with nothing scraped: degrade, never block the UI
      void fetch(`${API}/actor-runs/${data.id}/abort`, { method: "POST", headers: { Authorization: `Bearer ${token()}` } }).catch(() => {});
      const degraded: Market = { genre, listingCount: null, priceMin: null, priceMedian: null, priceMax: null, reviewsTotal: null, ratedListings: 0, avgRating: null, sampled: 0, status: "timeout", note: `actor ${status} after ${Math.round((Date.now() - started) / 1000)}s` };
      return degraded;
    }

    const out = summarize(genre, items);
    if (status !== "SUCCEEDED") out.note = `partial (${status})`;
    writeCache(ck, out);
    onLog?.(`apify ${genre}: ${out.listingCount} listings, median $${out.priceMedian}`);
    return out;
  } catch (e) {
    return { genre, listingCount: null, priceMin: null, priceMedian: null, priceMax: null, reviewsTotal: null, ratedListings: 0, avgRating: null, sampled: 0, status: "error", note: (e as Error).message };
  }
}
