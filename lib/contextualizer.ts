import { geminiJson } from "./gemini";
import { cached } from "./cache";
import { containsIp } from "./ip-filter";
import type { ExaHarvest, Passage } from "./exa";
import type { Evidence, Genre, Market } from "./types";
import type { Scored } from "./score";

/** Gemini is the contextualiser. It does two jobs and NEVER scores:
 *
 *  1. extractGenres  - reads raw Exa passages, throws out build logs / commerce / off-topic
 *                      drift, and clusters the genuine unmet wants into aesthetic genres.
 *  2. contextualise  - condenses ALL Exa evidence + ALL Apify market data + the code-computed
 *                      opportunity scores into a market brief, original concepts, and the
 *                      Hunyuan3D generation prompt.
 *
 *  Opportunity scoring lives in lib/score.ts. A number that changes between identical runs
 *  cannot be audited, so the model is never asked to produce one. */

export const PROMPT_SUFFIX =
  "single centered subject, full object in frame, simple solid form, minimal thin protrusions, flat stable base, no floating parts";

const IP_RULE = `ABSOLUTE RULE: you work only in original aesthetics, silhouettes, materials and forms.
Never output, reference, allude to, or build on any named character, franchise, studio, brand or
trademarked property. If a source passage mentions one, use only the FORM language around it and
discard the name. Genre names must be aesthetic descriptions ("chunky flexi blob", "deep-sea
bioluminescent", "brutalist monolith"), never proper nouns.`;

// ---------------------------------------------------------------- extraction

const EXTRACT_SCHEMA = {
  type: "object",
  properties: {
    genres: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string", description: "aesthetic/form label, lowercase, 2-4 words" },
          etsyQuery: { type: "string", description: "2-4 words a real Etsy BUYER would type to find this, e.g. 'crystal dragon figurine'. Plain shopper language, never academic or abstract." },
          rationale: { type: "string" },
          evidence: {
            type: "array",
            items: {
              type: "object",
              properties: {
                sourceIndex: { type: "integer", description: "the [P#] index of the passage this quote came from" },
                quote: { type: "string", description: "VERBATIM span copied from that passage, 15-320 chars" },
              },
              required: ["sourceIndex", "quote"],
            },
          },
        },
        required: ["name", "etsyQuery", "rationale", "evidence"],
      },
    },
    counts: {
      type: "object",
      properties: {
        unmetWant: { type: "integer" },
        buildLog: { type: "integer" },
        commerce: { type: "integer" },
        offTopic: { type: "integer" },
      },
      required: ["unmetWant", "buildLog", "commerce", "offTopic"],
    },
  },
  required: ["genres", "counts"],
};

type ExtractRaw = {
  genres: { name: string; etsyQuery: string; rationale: string; evidence: { sourceIndex: number; quote: string }[] }[];
  counts: { unmetWant: number; buildLog: number; commerce: number; offTopic: number };
};

export type Extraction = {
  genres: Genre[];
  counts: ExtractRaw["counts"];
  droppedQuotes: number;
};

const EXTRACT_SYSTEM = `You analyse web passages for a print-on-demand figurine business.
${IP_RULE}

Classify every passage as exactly one of:
  unmet_want - a real person states they want a figurine style that does not exist or they cannot find
  build_log  - someone showing off or documenting something they MADE ("look what I printed"). NOT a want.
  commerce   - product listing, shop page, or marketing copy. NOT a want.
  off_topic  - the passage is about something else entirely (category drift).

ONLY unmet_want passages may produce evidence. Build logs and product copy are the two most common
false positives and you must reject them even when they mention the right aesthetic words.

Then cluster the unmet wants into 4-8 aesthetic genres. For each genre also give etsyQuery: the short
phrase an actual SHOPPER would type into Etsy to find that thing. Shopper language, not your genre label -
"crystal dragon figurine", not "translucent crystalline elemental". This drives the market lookup, and an
abstract phrase returns a narrow fuzzy match that misrepresents the real market. Every genre needs at least one VERBATIM quote
copied exactly from a passage, with that passage's index. Never paraphrase a quote. Never invent a URL.`;

function renderPassages(passages: Passage[]): string {
  return passages
    .map((p, i) => `[P${i}] domain=${p.domain}\n${p.text.slice(0, 2200)}`)
    .join("\n\n---\n\n");
}

export async function extractGenres(h: ExaHarvest): Promise<Extraction> {
  const { value } = await cached<Extraction>("extract", { c: h.category, n: h.passages.length, v: 3 }, async () => {
    const raw = await geminiJson<ExtractRaw>(
      EXTRACT_SYSTEM,
      `Category the seller wants to enter: "${h.category}"\n\n` +
        `${h.passages.length} retrieved passages follow. Classify each, then cluster the genuine unmet wants.\n\n` +
        renderPassages(h.passages),
      EXTRACT_SCHEMA,
      0.3
    );

    let dropped = 0;
    const genres: Genre[] = [];

    for (const g of raw.genres ?? []) {
      if (containsIp(g.name).length) { dropped++; continue; }

      const evidence: Evidence[] = [];
      const sources = new Set<string>();

      for (const e of g.evidence ?? []) {
        const p = h.passages[e.sourceIndex];
        // index must resolve, and the quote must actually appear in that passage.
        // this is what stops a fabricated quote or a hallucinated source link.
        if (!p) { dropped++; continue; }
        const norm = (t: string) => t.replace(/\s+/g, " ").trim().toLowerCase();
        if (!norm(p.text).includes(norm(e.quote).slice(0, 60))) { dropped++; continue; }
        if (containsIp(e.quote).length) { dropped++; continue; }
        if (sources.has(p.url)) continue;
        sources.add(p.url);
        if (evidence.length < 3) evidence.push({ quote: e.quote.trim(), url: p.url, title: p.title });
      }

      const q = (g.etsyQuery || g.name).toLowerCase().trim();
      if (evidence.length) genres.push({
        name: g.name.toLowerCase().trim(),
        etsyQuery: containsIp(q).length ? g.name.toLowerCase().trim() : q,
        mentions: sources.size,
        evidence,
      });
    }

    genres.sort((a, b) => b.mentions - a.mentions || b.evidence.length - a.evidence.length);
    return { genres, counts: raw.counts, droppedQuotes: dropped };
  });

  return value;
}

// ------------------------------------------------------------ contextualise

const DESIGN_SCHEMA = {
  type: "object",
  properties: {
    brief: { type: "string", description: "3-5 sentence market brief condensing the demand evidence and the Etsy data" },
    concepts: {
      type: "array",
      minItems: 3,
      maxItems: 3,
      items: {
        type: "object",
        properties: {
          genre: { type: "string" },
          reasoning: { type: "string", description: "one sentence explaining this genre's computed score" },
          conceptName: { type: "string" },
          conceptDescription: { type: "string" },
          hunyuanPrompt: { type: "string", description: "visual prompt describing form, silhouette, surface and material" },
          listingTitle: { type: "string" },
          listingDescription: { type: "string" },
          tags: { type: "array", minItems: 8, maxItems: 8, items: { type: "string" } },
          suggestedPrice: { type: "number" },
        },
        required: ["genre", "reasoning", "conceptName", "conceptDescription", "hunyuanPrompt", "listingTitle", "listingDescription", "tags", "suggestedPrice"],
      },
    },
  },
  required: ["brief", "concepts"],
};

export type Design = {
  brief: string;
  concepts: {
    genre: string; reasoning: string; conceptName: string; conceptDescription: string;
    hunyuanPrompt: string; listingTitle: string; listingDescription: string;
    tags: string[]; suggestedPrice: number;
  }[];
};

const DESIGN_SYSTEM = `You are the contextualiser for a print-on-demand figurine business.
${IP_RULE}

You do NOT compute or adjust opportunity scores. They were computed deterministically in code and are
given to you as facts. Your job is to explain them and to design original product for the top genres.

The image model that receives your hunyuanPrompt is a single-image text-to-3D pipeline. Write the prompt
as a VISUAL description of one object: form, silhouette, proportion, surface texture, material.
No scene, no background, no story, no multiple objects, no text or lettering on the object.`;

export async function contextualize(
  category: string,
  genres: Genre[],
  markets: Market[],
  scores: Map<string, Scored>,
  topN = 3
): Promise<Design> {
  const ranked = [...genres].sort((a, b) => (scores.get(b.name)?.score ?? 0) - (scores.get(a.name)?.score ?? 0));
  const top = ranked.slice(0, topN);

  const evidenceBlock = ranked
    .map((g) => {
      const s = scores.get(g.name);
      const m = markets.find((x) => x.genre === g.name);
      return [
        `## ${g.name}`,
        `  computed opportunity score: ${s ? s.score : "n/a"}${s?.gate ? ` (GATED: ${s.gate})` : ""} ` +
          `[weight coverage ${s?.weightCoverage ?? "n/a"}; ${s?.parts.map((p) => `${p.name}=${p.value}`).join(", ") ?? ""}]`,
        `  net margin at p75 price: ${s?.netPctP75 != null ? `${(s.netPctP75 * 100).toFixed(1)}%` : "n/a"}`,
        m
          ? `  Etsy: ${m.totalListings ?? "?"} competing listings; organic price p25/median/p75 = $${m.priceP25}/$${m.priceMedian}/$${m.priceP75} ` +
            `(from ${m.sampled} organic physical listings, ${m.adsExcluded} promoted and ${m.digitalExcluded} digital excluded); ` +
            `${m.withCartsPct ?? "?"}% of listings have live carts; ${m.recentSalesPct ?? "?"}% sold recently; ` +
            `median incumbent shop reviews ${m.medianShopReviews ?? "?"}`
          : `  Etsy: no market data`,
        `  demand evidence (${g.mentions} independent sources):`,
        ...g.evidence.map((e) => `    "${e.quote}" -- ${e.url}`),
      ].join("\n");
    })
    .join("\n\n");

  const { value } = await cached<Design>(
    "design",
    { category, genres: top.map((g) => g.name), scores: top.map((g) => scores.get(g.name)?.score), v: 4 },
    async () => {
      const ask = async (extra: string) => geminiJson<Design>(
        DESIGN_SYSTEM,
        `Category: "${category}"\n\nEverything the research stage found:\n\n${evidenceBlock}\n\n` +
          `Write a market brief condensing this, then design ORIGINAL product for exactly these ${top.length} genres, ` +
          `highest score first: ${top.map((g) => g.name).join(", ")}.\n` +
          `For each: an original concept, a Hunyuan3D visual prompt, an Etsy listing title, a 2-3 sentence description, ` +
          `exactly 8 tags, and a suggestedPrice in USD informed by the organic p25-p75 band shown above (NOT the promoted prices).${extra}`,
        DESIGN_SCHEMA,
        0.85
      );

      let raw = await ask("");
      if ((raw.concepts?.length ?? 0) < top.length) {
        // the model under-delivered; the count is load-bearing for the UI, so ask once more explicitly
        raw = await ask(`\n\nCRITICAL: you must return EXACTLY ${top.length} concepts, one per genre listed. Do not merge or omit any.`);
      }
      if ((raw.concepts?.length ?? 0) < top.length) {
        throw new Error(`Gemini returned ${raw.concepts?.length ?? 0} concepts, expected ${top.length}`);
      }

      // the framing suffix is enforced in code, never left to the model
      for (const c of raw.concepts ?? []) {
        if (!c.hunyuanPrompt.includes(PROMPT_SUFFIX)) {
          c.hunyuanPrompt = `${c.hunyuanPrompt.replace(/[.\s]+$/, "")}, ${PROMPT_SUFFIX}`;
        }
        c.tags = (c.tags ?? []).filter((t) => containsIp(t).length === 0).slice(0, 8);
      }
      raw.concepts = (raw.concepts ?? []).filter((c) => containsIp(`${c.conceptName} ${c.conceptDescription}`).length === 0);
      return raw;
    }
  );

  return value;
}
