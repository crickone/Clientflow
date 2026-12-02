# Stage 1D: `adonisagent.ie` Marketing Site Redesign — Design Spec

Date: 2026-12-02
Status: Approved

## Goal

Bring the public marketing website (`sites/adonisagent/`) into visual and architectural alignment with the unified ADONIS brand system: Obsidian canvas (`#0B0C0E`), Clinical Cobalt accent (`#5B95FF` / `#071226` contrast), vendored `Inter Tight` + `Inter` + `Space Mono` typography, canonical wide-arch `A` mark + `ADONIS` wordmark, and honest single-agent positioning (retiring the chrome Greek-key sculpture, custom cursor aura, microscopic preview text, and retired "Three specialists" copy).

## Key Changes

1. **Unified Brand & Fonts (`sites/adonisagent/build.mjs` + `assets/site.css`):**
   - Vendor `inter-400-700-normal.woff2`, `inter-tight-400-700-normal.woff2`, and `space-mono-400-normal.woff2` from `app/src/app/fonts/google/` into `sites/adonisagent/assets/` and `app/public/sites/adonisagent/assets/`.
   - Adopt exact ADONIS Obsidian + Clinical Cobalt tokens across homepage and legal pages (`/privacy`, `/data-deletion`).
   - Retire `.cursor-aura`, `.sculpture` Greek-key maze, orbital rings, and `<11px` illegible UI labels.
2. **Proof-First Single-Agent Narrative (`sites/adonisagent/index.html` + `assets/site.js`):**
   - Hero opens with a clear thesis (*"The operating system that fills your rooms and runs your front desk."*), an inline business/URL prefill input feeding the `/api/site-demo-lead` demo dialog, and a legible illustrative Morning Brief + Approval cockpit preview.
   - Interactive 3-tab workflow stage (`Answer an enquiry`, `Build a campaign kit`, `Run the day`) framed cleanly around one agent (**Adonis**) with zero specialist/delegation language.
   - Four capability cards covering real platform breadth: Omnichannel Inbox & Voice, Campaigns/Ads/Content Studio, Schedule/Rooms/Commerce, and Branded Client App (with wearables & InBody).
   - Preserves all conversion hooks (`adonis:conversion`), form error/retry handling, honeypot, keyboard accessibility, reduced-motion respect, no-JS readability, and Meta-required legal footer (`Vantaige Limited`, `/privacy`, `/data-deletion`).
3. **Deployment Seed (`app/src/lib/cms/seedMarketingSite.ts`):**
   - Bump `MARKETING_SITE_REV` from `9` to `10` so the redesigned bundle deploys automatically on boot.
4. **Browser Verification (`sites/adonisagent/tests/browser.mjs`):**
   - Update assertions for single-agent preview labels and run headless Chromium checks across desktop (1440px), mobile (320px–1024px), reduced motion, no-JS, and mocked demo form error/retry/success flows.
