# FigureForge 🏆 - 1st Place, Best Use of Apify, Moonlighting with Gemini + Exa

**Team:** [Pranav Achar](https://github.com/PranavAchar01) & [Sahiel Bose](https://github.com/sahielbose)

**Finds a figurine people want but can't buy, designs it, models it in 3D, and prices it.**

[![Live demo](https://img.shields.io/badge/demo-live-brightgreen)](https://figure-forge-black.vercel.app)
[![Next.js](https://img.shields.io/badge/Next.js-16-black)](app)
[![Exa](https://img.shields.io/badge/Exa-semantic%20search-1F40ED)](lib/exa.ts)
[![Apify](https://img.shields.io/badge/Apify-Etsy%20data-97D700)](lib/apify.ts)
[![Gemini](https://img.shields.io/badge/Gemini-design-8E75B2)](lib/gemini.ts)

Type a category like "desk creatures" and get up to three original figurine concepts, each with a downloadable 3D model, an opportunity score, and a full cost breakdown. Built in one evening at Build Club's hack night in San Francisco on August 17, 2026.

## How It Works

```mermaid
flowchart LR
    A[Category] --> B["Exa<br/>find unmet wants"]
    B --> C["Gemini<br/>group into genres"]
    C --> D["Apify<br/>Etsy market data"]
    D --> E["Code<br/>opportunity score"]
    E --> F["Gemini<br/>design concepts"]
    F --> G["Flux + Hunyuan3D<br/>3D model"]
    G --> H["trimesh<br/>print check + costs"]
```

1. **Exa** searches for real people describing figurines they can't find.
2. **Gemini** keeps the genuine requests and groups them into genres.
3. **Apify** runs two Etsy actors to get listing counts, prices, and shop reviews.
4. **Plain code** scores each genre, so the ranking never comes from an LLM.
5. **Gemini** turns the research into original concepts and Etsy listing copy.
6. **Flux and Hunyuan3D** on fal.ai generate the 3D model.
7. **trimesh** checks that it can be printed, then the app works out Etsy fees, materials, labor, and postage.

## Opportunity Score

Each genre gets a score out of 100, calculated in [lib/score.ts](lib/score.ts):

| Signal | Weight | What it measures |
|---|---|---|
| Demand | 25% | How many separate sources ask for it |
| Margin | 25% | Profit left after fees and costs |
| Saturation | 20% | How many Etsy listings already compete |
| Entrenchment | 15% | How established the current shops are |
| Price spread | 10% | Room to charge more than the median |
| Supply | 5% | How many different shops sell it |

A genre that would lose money scores 0, however popular it is. If a signal is missing, the other weights are rescaled instead of guessing a value.

## Tech Stack

| Layer | Technology |
|---|---|
| App | Next.js 16, React 19, TypeScript, Tailwind |
| Search | Exa |
| Market data | Apify (`etsy-keyword-tool` and `etsy-listings-scraper`) |
| Reasoning and design | Gemini |
| 3D generation | Flux and Hunyuan3D on fal.ai |
| 3D viewer | three.js |
| Print check | Python and trimesh |
| Hosting | Vercel, with Vercel Blob for caching |

## Quick Start

You need Node 20.9+ and Python 3.

```bash
git clone https://github.com/sahielbose/FigureForge-GeminixExa.git
cd FigureForge-GeminixExa
npm install
pip install -r api/requirements.txt
npm run dev
```

Add your keys to `.env.local` before you start:

```
EXA_API_KEY=
APIFY_API_TOKEN=
GEMINI_API_KEY=
GEMINI_MODEL=gemini-3.5-flash
THREED_API_KEY=      # fal.ai
```

## Repo Structure

```
app/          Page and the streaming API route
components/   3D model viewer
lib/          One module per pipeline stage, plus caching
api/          Print check as a Vercel Python function
scripts/      Local print check, cache prewarm, and stage tests
```

## Tests

```bash
npm run test:score    # scoring rules
npm run test:econ     # fees and costs
```
