# FIGURE FORGE

Finds a figurine niche from what real people say they cannot buy, sizes the market on Etsy,
scores the opportunity in auditable code, designs an original for it, generates the 3D model,
and prices it against real unit economics.

    npm run dev        # http://localhost:3400
    npm run prewarm    # warm the disk cache for one demo input
    npm run demo       # FF_OFFLINE=1 - replays from cache, hard-fails on a miss

## Pipeline

| # | Stage | API | What it does |
|---|-------|-----|--------------|
| 1 | Demand | Exa (`type: "neural"`) | 5 differently-shaped semantic queries. Retrieves broadly; judges nothing. |
| 2 | Extract | Gemini | Classifies every passage as unmet-want / build-log / commerce / off-topic, keeps only real wants, clusters them into aesthetic genres, and emits the short phrase a *buyer* would type into Etsy. |
| 3 | Supply | Apify ×2 | `yumitori/etsy-keyword-tool` for true competing-listing counts and incumbent review mass; `yumitori/etsy-listings-scraper` for per-listing rows. Promoted and digital listings are excluded before any median is taken. |
| 4 | Score | **code** | Deterministic opportunity score. No LLM involved. |
| 5 | Design | Gemini | Condenses all Exa evidence + all Apify data + the computed scores into a market brief, original concepts, listing copy, and the Hunyuan3D prompt. |
| 6 | Generate | fal.ai | `flux/schnell` (text→image) → `hunyuan3d/v2/turbo` (image→GLB). |
| 7 | Print + P&L | python + trimesh | Watertight/manifold check, multi-pass repair, scale to 75mm, then full unit economics. |

## Why the numbers changed

Three defects in the first build were each verified against live APIs and fixed:

**Saturation was our own scrape cap.** `listingCount` was `items.length` with `maxItems: 40`, so five
genres read 40/40/40/39/24 - a near-constant. Real competing-listing counts now come from the keyword
actor and span 7,209 to 196,419 across genres, cross-corroborated to 0.02% by a second independent actor.

**Medians were inflated by promoted listings.** On `flexi articulated figurine` the promoted median is
$39.99 against an organic physical median of $8.50. The old pipeline reported $14.43 and every margin
was computed from it. Ads and digital downloads are now excluded before the median.

**Margin ignored every real cost.** It was `median price − filament`. Filament is the *sixth* most
important cost term. Postage alone is ~64% of COGS and labour is second. The old model overstated
margin by ~3.4× ($18.61 claimed vs $5.42 actual on a $19.99 free-shipping sale). Each card now shows
the naive figure struck through next to the real one.

## Opportunity score (`lib/score.ts`, `score-1.1.0`)

    score = 100 × Σ(weight × value) / Σ(weight over AVAILABLE terms)

| term | weight | meaning |
|---|---|---|
| demand | 0.25 | distinct sources stating the want, log-compressed (cap 12) |
| margin | 0.25 | net margin % at the p75 price, against a 35% target |
| saturation | 0.20 | competing Etsy listings, log-compressed (cap 200k), inverted |
| entrench | 0.15 | median incumbent shop reviews (cap 500), inverted |
| dispersion | 0.10 | (p75−p25)/median - pricing headroom (cap 2.0) |
| supply | 0.05 | distinct shops / sampled, inverted |

A **hard economic gate** returns 0 when net margin at the p75 price is negative - an unprofitable
niche is not an opportunity regardless of demand. Weights **renormalize over available terms only**;
a missing signal is never replaced by a default. Every score ships with its `parts[]`, its
`weightCoverage`, and a pinned `version`, all rendered on the card.

## Unit economics (`lib/economics.ts`)

Etsy fees verified against Etsy's Fees & Payments Policy (US seller, USD): $0.20 listing, 6.5%
transaction, 3% + $0.25 processing *on a base that includes shipping and sales tax*, offsite ads
15%/12% at expected value, 0% regulatory for US.

COGS covers filament + waste, electricity (EIA US average $0.1844/kWh), machine amortization,
maintenance, a yield adjustment for failed prints, post-processing labour, packaging and postage.

`ASSUMPTIONS` in that module marks every input `verified`, `partial`, or `assumed`. Postage is
`partial` and matters most - the July 2026 USPS change removed sub-1-lb rate tiers, so a 55g figurine
now bills at the old 12-16oz rate. **Default is buyer-pays-shipping**, because at US postage a
free-shipping 75mm figurine loses money at the real $9.99 market median (net −$3.46; breakeven $13.85).

## Keys

`.env.local`, gitignored:

    EXA_API_KEY=
    APIFY_API_TOKEN=
    THREED_API_KEY=      # fal.ai - flux + hunyuan3d
    GEMINI_API_KEY=
    GEMINI_MODEL=gemini-3.5-flash

Note `gemini-2.0-flash` is retired, and the API's own 404 message recommends `gemini-3.6-flash`,
which does not exist. Use `gemini-3.5-flash` or `gemini-flash-latest`.

## Integrity measures

- Gemini cites passage **indices**, never URLs. Quotes are then verified to appear verbatim in that
  passage before the evidence is kept, so a source link can't be hallucinated.
- The IP filter runs on genre names, quotes, concepts and tags; everything stripped is logged and counted on screen.
- The fixed text-to-3D framing suffix is appended in code, not left to the model.
- The opportunity score is never produced by an LLM.

## Caching

Every API response is written to `.cache/` keyed by a hash of its input; meshes are keyed by prompt and
kept in `public/meshes`. `FF_OFFLINE=1` turns any cache miss into a hard error. A warmed input replays
the full 7-stage pipeline in **0.0s**.

Mesh generation latency is highly variable - observed 25s, 35s, 48s, 64s, 76s and 188s for the same
endpoint. Pre-warm before demoing.

## Stage tests

    npm run test:pipeline "desk creatures"   # stages 1-5 with real APIs
    npm run test:score                       # scoring invariants: gate, renormalization, monotonicity
    npm run test:econ                        # economics against the researched worked example
    npm run test:hunyuan                     # text -> GLB
    npm run test:gemini                      # structured output
