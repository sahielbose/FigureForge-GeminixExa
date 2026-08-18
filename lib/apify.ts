import type { Market } from "./types";
import { keyFor, readCache, writeCache } from "./cache";

/** Stage 2 - Etsy supply. Two actors, run in parallel per genre:
 *
 *  yumitori/etsy-keyword-tool     -> real market size (`listings`), incumbent review mass,
 *                                    cart/sales velocity aggregates. This is the saturation source.
 *  yumitori/etsy-listings-scraper -> per-listing rows so we can EXCLUDE promoted and digital
 *                                    listings before taking a median.
 *
 *  Excluding ads matters enormously: on "flexi articulated figurine" the promoted median is
 *  $39.99 against an organic physical median of $8.50. Including them inflated our reported
 *  median to $14.43 and every margin computed from it. */

const KEYWORD_ACTOR = "yumitori~etsy-keyword-tool";
const LISTINGS_ACTOR = "yumitori~etsy-listings-scraper";
const API = "https://api.apify.com/v2";
const LISTINGS_TIMEOUT_MS = 60_000;
const KEYWORD_TIMEOUT_MS = 90_000; // the saturation source is worth a longer leash

function token(): string {
  const t = process.env.APIFY_API_TOKEN;
  if (!t) throw new Error("APIFY_API_TOKEN missing from .env.local");
  return t;
}

type Row = Record<string, unknown>;

function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const m = v.replace(/[$, ]/g, "").match(/-?\d+(\.\d+)?/);
    if (m) return Number(m[0]);
  }
  return null;
}

function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

const isAd = (r: Row) => Boolean(r.runningAds) || num(r.adSlot) !== null;
const isDigital = (r: Row) => Boolean(r.isDigital);

/** Run an actor asynchronously, poll, and hard-stop at `capMs`. Never blocks past the cap. */
async function runActor(actor: string, input: unknown, capMs: number, onLog?: (m: string) => void): Promise<Row[]> {
  const start = await fetch(`${API}/acts/${actor}/runs?memory=1024`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!start.ok) throw new Error(`apify ${actor} start ${start.status}: ${(await start.text()).slice(0, 200)}`);
  const { data } = (await start.json()) as { data: { id: string; defaultDatasetId: string } };
  onLog?.(`${actor} run ${data.id}`);

  const began = Date.now();
  let status = "READY";
  while (Date.now() - began < capMs) {
    await new Promise((r) => setTimeout(r, 3000));
    const st = await fetch(`${API}/actor-runs/${data.id}`, { headers: { Authorization: `Bearer ${token()}` } });
    if (!st.ok) continue;
    status = ((await st.json()) as { data: { status: string } }).data.status;
    if (["SUCCEEDED", "FAILED", "ABORTED", "TIMED-OUT"].includes(status)) break;
  }
  if (!["SUCCEEDED", "FAILED", "ABORTED", "TIMED-OUT"].includes(status)) {
    void fetch(`${API}/actor-runs/${data.id}/abort`, { method: "POST", headers: { Authorization: `Bearer ${token()}` } }).catch(() => {});
    throw new Error(`${actor} exceeded ${Math.round(capMs / 1000)}s cap (status ${status})`);
  }

  const ds = await fetch(`${API}/datasets/${data.defaultDatasetId}/items?clean=true&limit=100`, {
    headers: { Authorization: `Bearer ${token()}` },
  });
  if (!ds.ok) throw new Error(`${actor} dataset ${ds.status}`);
  const items = await ds.json();
  if (!Array.isArray(items)) throw new Error(`${actor} returned ${JSON.stringify(items).slice(0, 160)}`);
  return items as Row[];
}

function emptyMarket(genre: string, status: Market["status"], note: string): Market {
  return {
    genre, totalListings: null, priceMin: null, priceP25: null, priceMedian: null, priceP75: null, priceMax: null,
    sampled: 0, adsExcluded: 0, digitalExcluded: 0, distinctShops: null, cartsTotal: null, avgCarts: null,
    withCartsPct: null, recentSalesPct: null, bestsellerPct: null, medianShopReviews: null, avgShopRating: null,
    adDensityPct: null, status, note, sources: [],
  };
}

export async function runSupply(genre: string, etsyQuery: string, onLog?: (m: string) => void): Promise<Market> {
  // search what a buyer would actually type, not our descriptive genre label
  const query = /figur|statue|model|toy|sculpt/i.test(etsyQuery) ? etsyQuery : `${etsyQuery} figurine`;
  const ck = keyFor("apify", { query, v: 4 });
  const hit = await readCache<Market>(ck);
  if (hit) return hit;
  if (process.env.FF_OFFLINE === "1") return emptyMarket(genre, "error", "offline cache miss");

  const [kw, listings] = await Promise.allSettled([
    runActor(KEYWORD_ACTOR, { seeds: [query], depth: 1, maxKeywords: 5 }, KEYWORD_TIMEOUT_MS, onLog),
    runActor(LISTINGS_ACTOR, { queries: [query], maxPages: 1, maxResults: 48, includeAds: true }, LISTINGS_TIMEOUT_MS, onLog),
  ]);

  const m = emptyMarket(genre, "ok", "");
  const notes: string[] = [];

  if (kw.status === "fulfilled" && kw.value.length) {
    const k = kw.value[0];
    m.totalListings = num(k.listings);
    m.medianShopReviews = num(k.median_shop_reviews);
    m.avgShopRating = num(k.avg_shop_rating);
    m.avgCarts = num(k.avg_carts);
    m.cartsTotal = num(k.carts_total);
    m.withCartsPct = num(k.with_carts_pct);
    m.recentSalesPct = num(k.recent_sales_pct);
    m.bestsellerPct = num(k.bestseller_pct);
    m.adDensityPct = num(k.ad_density_pct);
    m.sources.push(KEYWORD_ACTOR);
  } else {
    notes.push(`keyword-tool: ${kw.status === "rejected" ? (kw.reason as Error).message : "no rows"}`);
  }

  if (listings.status === "fulfilled" && listings.value.length) {
    const rows = listings.value;
    const ads = rows.filter(isAd);
    const digital = rows.filter((r) => !isAd(r) && isDigital(r));
    const organic = rows.filter((r) => !isAd(r) && !isDigital(r));
    const prices = organic.map((r) => num(r.price)).filter((p): p is number => p !== null && p > 0 && p < 2000).sort((a, b) => a - b);

    m.adsExcluded = ads.length;
    m.digitalExcluded = digital.length;
    m.sampled = prices.length;
    if (prices.length) {
      m.priceMin = prices[0];
      m.priceP25 = Number(quantile(prices, 0.25).toFixed(2));
      m.priceMedian = Number(quantile(prices, 0.5).toFixed(2));
      m.priceP75 = Number(quantile(prices, 0.75).toFixed(2));
      m.priceMax = prices[prices.length - 1];
    }
    m.distinctShops = new Set(organic.map((r) => String(r.shopId ?? r.shopName ?? ""))).size || null;
    if (m.cartsTotal === null) {
      const carts = organic.map((r) => num(r.inCartCount)).filter((c): c is number => c !== null);
      if (carts.length) m.cartsTotal = carts.reduce((a, b) => a + b, 0);
    }
    m.sources.push(LISTINGS_ACTOR);
  } else {
    notes.push(`listings: ${listings.status === "rejected" ? (listings.reason as Error).message : "no rows"}`);
  }

  if (!m.sources.length) return emptyMarket(genre, "timeout", notes.join("; "));
  if (notes.length) { m.status = "partial"; m.note = notes.join("; "); }

  await writeCache(ck, m);
  onLog?.(`${genre}: ${m.totalListings ?? "?"} listings on Etsy, organic median $${m.priceMedian} (excluded ${m.adsExcluded} ads, ${m.digitalExcluded} digital)`);
  return m;
}
