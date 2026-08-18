import type { Concept, DemandResult, Market } from "./types";
import { cached } from "./cache";

const PROMPT_SUFFIX =
  "single centered subject, full object in frame, simple solid form, minimal thin protrusions, flat stable base, no floating parts";

const SYSTEM = `You are a print-on-demand figurine merchandiser. You never invent, reference, or allude to any
named character, franchise, brand, or trademarked property. You work only in original aesthetics, silhouettes and forms.
Return STRICT JSON only. No markdown fences, no commentary.`;

function userPrompt(category: string, demand: DemandResult, markets: Market[]): string {
  const evidence = demand.genres
    .map((g) => `- ${g.name} (${g.mentions} sources)\n${g.evidence.map((e) => `    "${e.quote}" [${e.url}]`).join("\n")}`)
    .join("\n");
  const supply = markets
    .map((m) =>
      m.status === "ok"
        ? `- ${m.genre}: ${m.listingCount} Etsy listings, price min/median/max $${m.priceMin}/$${m.priceMedian}/$${m.priceMax}, ${m.ratedListings} listings carry star ratings (avg ${m.avgRating ?? "n/a"})`
        : `- ${m.genre}: market data unavailable (${m.status})`
    )
    .join("\n");

  return `Category the seller wants to enter: "${category}"

DEMAND EVIDENCE (from semantic web search of people describing figurine styles they want):
${evidence}

SUPPLY / MARKET DATA (from live Etsy scrapes):
${supply}

Tasks:
a) For every genre above, compute opportunityScore = (demand signal / saturation) weighted by median price.
   demand signal = source mentions; saturation = Etsy listing count (treat unavailable as 40).
   Normalise the result to a 0-100 scale. Rank genres by score. Give ONE sentence of reasoning each.
b) Take the top 3. Write an ORIGINAL figurine concept for each: a name and a 2-sentence description.
   Original designs only. Never a named character, franchise or trademarked property.
c) Write a text-to-3D generation prompt for each concept, describing form, silhouette and surface.
   You MUST end every threeDPrompt with exactly this suffix, comma-separated: "${PROMPT_SUFFIX}"
d) Write an Etsy listing title, a 2-3 sentence description, exactly 8 tags, and a suggestedPrice in USD
   (price at or slightly above the genre's Etsy median; if unavailable use 28).

Return JSON of shape:
{"ranked":[{"genre":string,"opportunityScore":number,"reasoning":string}],
 "concepts":[{"genre":string,"opportunityScore":number,"reasoning":string,"conceptName":string,
   "conceptDescription":string,"threeDPrompt":string,"listingTitle":string,"listingDescription":string,
   "tags":[8 strings],"suggestedPrice":number}]}`;
}

export type ScoreResult = { ranked: { genre: string; opportunityScore: number; reasoning: string }[]; concepts: Concept[] };

/** Stage 3 - OpenAI gpt-4o scores the genres and designs the top 3. */
export async function runScoreAndDesign(category: string, demand: DemandResult, markets: Market[]): Promise<ScoreResult> {
  const key = process.env.OPENAI_API_KEY;
  const payload = { category, genres: demand.genres.map((g) => g.name), markets: markets.map((m) => [m.genre, m.listingCount, m.priceMedian]) };

  const { value } = await cached<ScoreResult>("design", payload, async () => {
    if (!key) {
      throw new Error(
        "OPENAI_API_KEY is empty. Stage 3 (score + design, gpt-4o) cannot run. Add the key to .env.local and re-run — every other stage is live."
      );
    }
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "gpt-4o",
        temperature: 0.8,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: SYSTEM },
          { role: "user", content: userPrompt(category, demand, markets) },
        ],
      }),
    });
    if (!res.ok) throw new Error(`OpenAI ${res.status}: ${(await res.text()).slice(0, 400)}`);
    const json = (await res.json()) as { choices: { message: { content: string } }[] };
    const parsed = JSON.parse(json.choices[0].message.content) as ScoreResult;

    // enforce the fixed 3D-prompt suffix regardless of what the model returned
    for (const c of parsed.concepts ?? []) {
      if (!c.threeDPrompt.includes(PROMPT_SUFFIX)) {
        c.threeDPrompt = `${c.threeDPrompt.replace(/[.\s]+$/, "")}, ${PROMPT_SUFFIX}`;
      }
    }
    return parsed;
  });

  return value;
}
