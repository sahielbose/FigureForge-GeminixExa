import { cached } from "./cache";
import { containsIp } from "./ip-filter";

/** Stage 1a - raw semantic retrieval. This module only FETCHES; judging which passages are
 *  genuine unmet wants is Gemini's job (lib/contextualizer.ts).
 *
 *  Why: a single "perfect" query does not generalise. Measured hit rate for a hand-tuned
 *  want-shaped query was 15/15 on action figures but 3/30 on two unrelated categories.
 *  The dominant off-target class is not commerce - it is DIY build logs ("look what I made")
 *  and category drift on polysemous nouns. No query shape filters those out, so we retrieve
 *  broadly across several shapes and classify afterwards. */

const EXA = "https://api.exa.ai/search";

const COMMUNITY_DOMAINS = [
  "reddit.com", "printables.com", "makerworld.com", "thingiverse.com", "cults3d.com",
  "forum.prusa3d.com", "forum.bambulab.com", "boardgamegeek.com", "rpg.net", "discourse.shapr3d.com",
];
const SHOP_DOMAINS = ["etsy.com", "amazon.com", "aliexpress.com", "ebay.com", "temu.com", "walmart.com", "shopify.com"];

export type Passage = { url: string; title: string; text: string; query: string; domain: string };

export type ExaHarvest = {
  category: string;
  queries: string[];
  passages: Passage[];
  fetched: number;
  droppedCommerce: number;
  droppedIp: string[];
};

const CART_MARKERS = ["add to cart", "add to basket", "proceed to checkout", "subtotal", "buy it now"];

function buildQueries(category: string): { q: string; include?: string[]; exclude?: string[] }[] {
  const c = category.trim();
  return [
    { q: `wishlist thread where collectors describe the ${c} figurine style they wish existed but cannot buy anywhere`, exclude: SHOP_DOMAINS },
    { q: `I wish someone made a ${c} figurine like this, I have searched everywhere and nobody sells one`, include: COMMUNITY_DOMAINS },
    { q: `why does nobody sell ${c} figurines in this style, there is a gap in the market`, include: COMMUNITY_DOMAINS },
    { q: `discussion of what is missing from ${c} figurines currently available, what people want instead`, exclude: SHOP_DOMAINS },
    { q: `${c} figurine aesthetic and silhouette people keep asking for that no maker has printed`, exclude: SHOP_DOMAINS },
  ];
}

async function exaSearch(query: string, include?: string[], exclude?: string[]): Promise<{ url: string; title?: string; text?: string }[]> {
  const key = process.env.EXA_API_KEY;
  if (!key) throw new Error("EXA_API_KEY missing from .env.local");
  const body: Record<string, unknown> = {
    query,
    type: "neural",
    numResults: 12,
    contents: { text: { maxCharacters: 4000 } },
  };
  if (include) body.includeDomains = include;
  else if (exclude) body.excludeDomains = exclude;

  const res = await fetch(EXA, {
    method: "POST",
    headers: { "x-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Exa ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return ((await res.json()) as { results?: { url: string; title?: string; text?: string }[] }).results ?? [];
}

export async function harvest(category: string): Promise<ExaHarvest> {
  const specs = buildQueries(category);

  const { value: batches } = await cached("exa", { category, v: 5 }, async () =>
    Promise.all(specs.map((s) => exaSearch(s.q, s.include, s.exclude)))
  );

  const passages: Passage[] = [];
  const droppedIp: string[] = [];
  const seen = new Set<string>();
  let fetched = 0;
  let droppedCommerce = 0;

  batches.forEach((results, i) => {
    for (const r of results) {
      fetched++;
      const text = (r.text ?? "").replace(/\s+/g, " ").trim();
      if (text.length < 200) continue;
      if (CART_MARKERS.some((m) => text.toLowerCase().includes(m))) { droppedCommerce++; continue; }
      if (seen.has(r.url)) continue;
      seen.add(r.url);

      const ip = containsIp(text);
      let domain = r.url;
      try { domain = new URL(r.url).hostname; } catch { /* keep raw */ }
      if (ip.length) droppedIp.push(...ip.map((h) => `${h} @ ${domain}`));

      passages.push({ url: r.url, title: r.title ?? domain, text: text.slice(0, 3500), query: specs[i].q, domain });
    }
  });

  return {
    category,
    queries: specs.map((s) => s.q),
    passages,
    fetched,
    droppedCommerce,
    droppedIp: Array.from(new Set(droppedIp)),
  };
}
