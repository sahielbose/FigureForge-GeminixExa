# FIGURE FORGE

Finds a figurine niche, designs an original for it, and prices it — every stage on a live API.

    npm run dev        # http://localhost:3400
    npm run prewarm    # warm the disk cache for one demo input
    npm run demo       # FF_OFFLINE=1 — replays cached inputs, hard-fails on a cache miss

## Pipeline

| # | Stage | API | What it does |
|---|-------|-----|--------------|
| 1 | Demand | Exa (`type: "neural"`) | 4 want-shaped semantic queries, page contents pulled for quotable evidence. Extracts style/form language only; franchises and named characters are stripped by `lib/ip-filter.ts` and logged. |
| 2 | Supply | Apify `automation-lab/etsy-scraper` | One async actor run per candidate genre, fired in parallel, polled, hard 60s cap with graceful degradation. Returns listing count and price min/median/max. |
| 3 | Score + Design | gpt-4o | Ranks genres by demand/saturation weighted by median price, then writes 3 original concepts, 3D prompts, listing copy and 8 tags. Strict JSON. |
| 4 | Generate | fal.ai `hyper3d/rodin` | 3 text-to-3D jobs in parallel, GLBs downloaded to `public/meshes`, rendered with three.js + OrbitControls, auto-rotate. |
| 5 | Print check | python + trimesh | Watertight/manifold check, hole repair, scale to 75mm tall, volume → grams → cost → print time. Non-watertight meshes get a warning badge. |

Costs: `grams = volume_cm3 × 1.24 × 0.20`, `cost = grams × $0.025`, `time = grams × 1.8 min`,
`margin = Etsy median price − material cost` (falls back to the suggested price when a scrape degrades; the card says which).

## Keys

`.env.local`, gitignored:

    EXA_API_KEY=
    APIFY_API_TOKEN=
    THREED_API_KEY=      # fal.ai
    OPENAI_API_KEY=      # optional, see below

Stage 3 calls `gpt-4o` directly when `OPENAI_API_KEY` is set. With it empty it reaches the same
model through fal.ai's `any-llm` gateway using `THREED_API_KEY`. The card footer reports which path ran.

## Caching

Every API response is written to `.cache/` keyed by a hash of its input; meshes are keyed by prompt and
kept in `public/meshes`. A repeat run of a warmed input serves entirely from disk. `FF_OFFLINE=1` turns
any cache miss into a hard error so a stage demo can never silently reach the network.

## Standalone stage tests

    npm run test:exa "desk creatures"
    npm run test:llm "desk creatures"
    python3 scripts/printcheck.py public/meshes/<file>.glb
