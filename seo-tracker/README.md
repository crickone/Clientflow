# Walshe & Co. — Search Authority

Self-contained Next.js 15 + SQLite search intelligence workbench for Walshe & Co. Tracks Google Organic Search (#1-#100), Local 3-Pack, and Google Maps (#1-#20) positions for clients, prospects, and local competitors, and runs live keyword research to generate page-by-page content blueprints.

Built to the Walshe & Co. Swiss Brutalist design system with Archival Light default polarity and Obsidian Dark toggle.

## Quick Start (Local)

```bash
cd seo-tracker
npm install
npm run dev
```

Open `http://localhost:3200`.

Out of the box, the app runs in **Demo Mode** (deterministic offline SERPs, $0 cost) and includes a one-click **Load Sample Data** button on the overview page so you can explore charts, the SERP Inspector, competitor backfill, and shareable client reports immediately.

## Connecting Live Google SERP Data

Copy `.env.example` to `.env.local` and add credentials for either provider:

### Option 1: DataForSEO (Recommended for top-100 Organic + exact-town Maps)
```env
SEO_SERP_PROVIDER=auto
DATAFORSEO_LOGIN=your-login@example.com
DATAFORSEO_PASSWORD=your-api-password
```

### Option 2: Serper.dev (Fast single-key setup with free starter credits)
```env
SEO_SERP_PROVIDER=auto
SERPER_API_KEY=your-serper-api-key
```

You can also switch providers, adjust the monthly USD spend cap, tune Serper organic depth, and test credentials from `/settings`.

## Production & Railway Deployment

1. Root the Railway service at `seo-tracker/` (uses `seo-tracker/Dockerfile` with `output: "standalone"`).
2. Mount a persistent volume at `/app/data` so `seo-tracker.db` persists across deploys.
3. Set environment variables:
   - `DATAFORSEO_LOGIN` + `DATAFORSEO_PASSWORD` and/or `SERPER_API_KEY`
   - `ADMIN_PASSWORD` (enables the single-password agency login gate; public `/r/[token]` reports and `/api/health` remain accessible)
   - `AUTH_SECRET` (optional dedicated HMAC signing secret; defaults to `ADMIN_PASSWORD`)
   - `CRON_SECRET` (optional bearer token for `POST /api/cron/run`; an in-process 15-minute scheduler also runs automatically)

## Verification Commands

```bash
cd seo-tracker
npm run typecheck
npm test
npm run build
```
