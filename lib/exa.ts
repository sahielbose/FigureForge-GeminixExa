import type { DemandResult, Evidence, Genre } from "./types";
import { cached } from "./cache";
import { containsIp, isCleanStyle } from "./ip-filter";

const EXA = "https://api.exa.ai/search";

/** Style/form vocabulary. Genres are aesthetics and silhouettes, never characters. */
const STYLE_LEXICON: Record<string, string[]> = {
  "flexi articulated": ["flexi", "articulated", "poseable", "ball joint", "jointed", "print-in-place", "print in place"],
  "chunky blob": ["chunky", "blobby", "blob", "squishy", "roly poly", "round and fat", "chonky", "pudgy"],
  cottagecore: ["cottagecore", "cottage core", "mushroom", "toadstool", "forest witch", "fairy garden", "whimsical woodland"],
  "kaiju silhouette": ["kaiju", "monster silhouette", "giant monster", "reptilian monster", "creature feature"],
  "low-poly geometric": ["low poly", "low-poly", "faceted", "geometric", "polygonal", "crystalline"],
  "dark academia gothic": ["gothic", "dark academia", "victorian", "occult", "macabre", "memento mori"],
  "kawaii chibi": ["kawaii", "chibi", "cute mini", "super deformed", "big head small body"],
  "brutalist minimal": ["brutalist", "minimalist", "monolithic", "abstract form", "sculptural block"],
  "cyberpunk mech": ["mech", "cyberpunk", "mecha", "robot suit", "exosuit", "cyber"],
  "cursed goblincore": ["goblincore", "cursed", "weird little guy", "gremlin", "goblin", "unhinged"],
  "botanical hybrid": ["plant hybrid", "succulent", "botanical", "flora creature", "moss", "leafy"],
  "deep sea creature": ["deep sea", "anglerfish", "cephalopod", "octopus", "tentacle", "abyssal", "jellyfish"],
  "skeletal anatomical": ["skeleton", "skeletal", "anatomical", "bone", "ribcage", "skull"],
  "art deco streamline": ["art deco", "streamline", "deco", "art nouveau"],
  "wobbly handmade ceramic": ["handmade look", "ceramic", "clay look", "wobbly", "lumpy", "hand sculpted"],
  "steampunk clockwork": ["steampunk", "clockwork", "gears", "brass", "cog"],
  "translucent resin glow": ["translucent", "glow in the dark", "resin", "see through", "frosted"],
  "desk gremlin ergonomic": ["desk toy", "desk buddy", "fidget", "paperweight", "pen holder", "cable holder"],
};

const COMMERCE_MARKERS = ["add to cart", "add to basket", "subtotal", "proceed to checkout", "buy now"];

/** sentences that read like an unmet want are the money shot - rank them first */
const WANT_SIGNALS = ["i wish", "wish someone", "can't find", "cant find", "nobody", "no one makes", "no one sells",
  "looking for", "would love", "why does no", "doesn't exist", "does not exist", "someone should make",
  "i want a", "i'd buy", "id buy", "searched everywhere", "impossible to find", "never seen anyone"];

const escapeRe = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const hasTerm = (haystack: string, term: string) => new RegExp(`\\b${escapeRe(term)}\\b`, "i").test(haystack);

function wantScore(s: string): number {
  const l = s.toLowerCase();
  return WANT_SIGNALS.reduce((n, w) => n + (l.includes(w) ? 1 : 0), 0);
}

type ExaResult = { url: string; title?: string; text?: string };

function buildQueries(category: string): string[] {
  const c = category.trim();
  return [
    `I wish someone made a ${c} figurine like this but nobody sells one`,
    `looking for a ${c} figurine but can't find one anywhere, describing the style I want`,
    `nobody makes a ${c} figure in this style, here's what it should look like`,
    `3d printing community discussion: the ${c} figurine style everyone wants and no one prints`,
  ];
}

async function exaSearch(query: string, includeDomains?: string[]): Promise<ExaResult[]> {
  const key = process.env.EXA_API_KEY;
  if (!key) throw new Error("EXA_API_KEY missing from .env.local");
  const body: Record<string, unknown> = {
    query,
    type: "neural", // semantic, explicitly not keyword
    numResults: 12,
    contents: { text: { maxCharacters: 3000 } },
  };
  if (includeDomains) body.includeDomains = includeDomains;
  const res = await fetch(EXA, {
    method: "POST",
    headers: { "x-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Exa ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const json = (await res.json()) as { results?: ExaResult[] };
  return json.results ?? [];
}

function sentences(text: string): string[] {
  return text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 40 && s.length < 320);
}

/** Modifier mining: words describing a figurine, used when the fixed lexicon is thin. */
function mineModifiers(text: string): string[] {
  const out: string[] = [];
  const re = /\b((?:[a-z][a-z-]{3,}\s+){1,2})(?:figurine|figure|miniature|statuette|sculpt)\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text.toLowerCase())) !== null) {
    const phrase = m[1].trim();
    if (/^(of|the|a|an|this|that|my|your|it|is|was|and|for|with|some|any|first|second|custom|resin|printed|3d)\b/.test(phrase)) continue;
    if (phrase.split(/\s+/).some((w) => STOP.has(w))) continue;
    out.push(phrase);
  }
  return out;
}
const STOP = new Set(["that", "this", "there", "their", "which", "would", "could", "about", "other", "these", "those", "were", "have", "from", "into", "just", "like", "your", "when", "what", "been", "more", "very", "than", "them", "they", "with", "make", "made", "want", "wish"]);

export async function runDemand(category: string): Promise<DemandResult> {
  const queries = buildQueries(category);
  const filtered: string[] = [];
  const perGenre = new Map<string, { evidence: Evidence[]; sources: Set<string> }>();
  let scanned = 0;

  const { value: batches } = await cached("exa", { category, v: 3 }, async () => {
    const communityDomains = ["reddit.com", "printables.com", "makerworld.com", "thingiverse.com", "forum.prusa3d.com", "3dprintingforum.com"];
    const runs = await Promise.all([
      exaSearch(queries[0]),
      exaSearch(queries[1], communityDomains),
      exaSearch(queries[2], communityDomains),
      exaSearch(queries[3]),
    ]);
    return runs;
  });

  for (const results of batches) {
    for (const r of results) {
      const text = r.text ?? "";
      if (!text) continue;
      const lowered = text.toLowerCase();
      if (COMMERCE_MARKERS.some((m) => lowered.includes(m))) continue; // storefront, not a stated want
      scanned++;

      const ipHits = containsIp(text);
      if (ipHits.length) filtered.push(...ipHits.map((h) => `${h} @ ${new URL(r.url).hostname}`));

      const sents = sentences(text)
        .filter((s) => containsIp(s).length === 0)
        .sort((a, b) => wantScore(b) - wantScore(a));

      for (const [genre, terms] of Object.entries(STYLE_LEXICON)) {
        const hitSentence = sents.find((s) => terms.some((t) => hasTerm(s, t)));
        if (!hitSentence) continue;
        if (!perGenre.has(genre)) perGenre.set(genre, { evidence: [], sources: new Set() });
        const bucket = perGenre.get(genre)!;
        if (bucket.sources.has(r.url)) continue;
        bucket.sources.add(r.url);
        if (bucket.evidence.length < 3) {
          bucket.evidence.push({ quote: hitSentence, url: r.url, title: r.title ?? new URL(r.url).hostname });
        }
      }

      for (const phrase of mineModifiers(text)) {
        if (!isCleanStyle(phrase)) {
          filtered.push(`${phrase} @ ${new URL(r.url).hostname}`);
          continue;
        }
        const known = Object.keys(STYLE_LEXICON).some((g) => g.includes(phrase.split(" ")[0]));
        if (known) continue;
        if (!perGenre.has(phrase)) perGenre.set(phrase, { evidence: [], sources: new Set() });
        const bucket = perGenre.get(phrase)!;
        if (bucket.sources.has(r.url)) continue;
        bucket.sources.add(r.url);
        const s = sents.find((x) => hasTerm(x, phrase));
        if (s && bucket.evidence.length < 3) bucket.evidence.push({ quote: s, url: r.url, title: r.title ?? new URL(r.url).hostname });
      }
    }
  }

  const genres: Genre[] = Array.from(perGenre.entries())
    .map(([name, v]) => ({ name, mentions: v.sources.size, evidence: v.evidence }))
    .filter((g) => g.evidence.length > 0)
    .sort((a, b) => b.mentions - a.mentions || b.evidence.length - a.evidence.length)
    .slice(0, 8);

  return { query: category, genres, filtered: Array.from(new Set(filtered)).slice(0, 40), sourcesScanned: scanned, queries };
}
