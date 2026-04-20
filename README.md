# AI Ecom Engine

Production-ready AI-powered ecommerce operating system. Runs a full daily pipeline: product discovery → AI listing generation → Shopify publishing → social content creation → analytics reporting.

## What it does

| Pipeline | What happens |
|----------|-------------|
| **Product** | Fetches Google Trends data → scores products by opportunity → generates SEO-optimised Shopify listings via GPT-4o → publishes to Shopify |
| **Content** | Generates TikTok scripts, 5 Instagram caption variations, 3 ad hooks per product + 7-email automation flows |
| **Report** | Pulls Shopify revenue/order data → builds daily Markdown report with revenue summary, top products, and recommended actions |

## Quick start

```bash
# 1. Install dependencies
npm install

# 2. Copy and configure environment
cp .env.example .env
# Edit .env — set USE_MOCK_DATA=true to run without API keys

# 3. Run the full daily pipeline
npm run daily
```

Outputs land in `outputs/`:
- `outputs/products/products-YYYY-MM-DD.json`
- `outputs/content/content-YYYY-MM-DD.json`
- `outputs/reports/report-YYYY-MM-DD.md`

## Environment variables

| Variable | Required | Description |
|----------|----------|-------------|
| `USE_MOCK_DATA` | No | Set `true` to run without any API keys |
| `OPENAI_API_KEY` | Yes (live) | GPT-4o for listing and content generation |
| `SHOPIFY_STORE_DOMAIN` | Yes (live) | e.g. `your-store.myshopify.com` |
| `SHOPIFY_ACCESS_TOKEN` | Yes (live) | Private app token (`shpat_xxx`) |
| `SERPAPI_KEY` | Yes (live) | Google Trends via SerpAPI |
| `BUFFER_API_KEY` | Optional | Buffer API key for live post scheduling |
| `BUFFER_ORGANIZATION_ID` | Optional | Buffer organization ID to target; if omitted, the first org is used |
| `BUFFER_INSTAGRAM_CHANNEL_ID` | Optional | Exact Buffer channel ID for Instagram |
| `BUFFER_TIKTOK_CHANNEL_ID` | Optional | Exact Buffer channel ID for TikTok |
| `BUFFER_ENABLED_PLATFORMS` | Optional | Comma-separated publish targets, e.g. `tiktok` or `instagram,tiktok` |
| `ENABLE_VIDEO_GENERATION` | Optional | Set `true` to generate TikTok video assets during the content pipeline |
| `OPENAI_VIDEO_MODEL` | Optional | OpenAI video model, e.g. `sora-2` or `sora-2-pro` |
| `OPENAI_VIDEO_SIZE` | Optional | Output size for video generation, default `720x1280` |
| `OPENAI_VIDEO_SECONDS` | Optional | Video duration in seconds |
| `VIDEO_DELETE_AFTER_HOURS` | Optional | Delete generated local video assets this many hours after their scheduled post time |
| `VIDEO_PUBLIC_BASE_URL` | Optional | Public base URL for generated video files so Buffer can fetch them |
| `VIDEO_BLOB_PREFIX` | Optional | Folder prefix to use when uploading generated videos into Vercel Blob |
| `BLOB_READ_WRITE_TOKEN` | Optional | Vercel Blob token used to upload and delete public video assets |

## Individual pipelines

```bash
npm run products    # Discovery + listing generation + Shopify publish
npm run content     # Social content + email flows + schedule
npm run report      # Analytics + daily Markdown report
npm run discover    # Discovery only (trend fetch + scoring)
```

## Project structure

```
ai-ecom-engine/
├── run-daily.js              # Master orchestrator
├── config/index.js           # Central config (env vars + constants)
├── modules/
│   ├── discovery/            # Trend fetching + product scoring
│   ├── shopify/              # Shopify REST API client + operations
│   ├── content/              # Listing, social, and email generators
│   ├── analytics/            # Shopify analytics + report builder
│   └── scheduler/            # Posting schedule builder
├── pipelines/                # End-to-end pipeline orchestrators
├── outputs/                  # Generated files (gitignored)
└── utils/                    # Logger, file writer, OpenAI wrapper
```

## Architecture notes

- **Mock mode**: every external API call has a realistic mock fallback controlled by `USE_MOCK_DATA=true`. The full pipeline runs without spending a single API credit.
- **Fault isolation**: each pipeline is wrapped in a `safeRun()` boundary — one failure never crashes the others.
- **Shopify drafts**: products are always created as `status: draft` so a human reviews before publishing.
- **Rate limiting**: Shopify client includes automatic retry (3×, exponential backoff) and 429 handling.
- **Outputs are dated**: all files are named `YYYY-MM-DD` so daily runs never overwrite each other.
- **Buffer scheduling**: when `BUFFER_API_KEY` is set, the content pipeline schedules generated Instagram/TikTok posts in Buffer and records the result in `outputs/content/content-YYYY-MM-DD.json`.
- **Sora video generation**: when `ENABLE_VIDEO_GENERATION=true`, the content pipeline generates TikTok video assets with OpenAI's Video API and saves them under `outputs/videos/`. To attach those assets to Buffer posts, they must also be publicly reachable through `VIDEO_PUBLIC_BASE_URL`.
- **Blob hosting**: if `BLOB_READ_WRITE_TOKEN` is present, generated videos are uploaded to public Vercel Blob URLs automatically and Buffer uses those URLs for TikTok posts.
- **Video cleanup**: generated local files and any uploaded Blob URLs recorded in prior content manifests are automatically deleted once they are older than `VIDEO_DELETE_AFTER_HOURS` past their scheduled post time.
