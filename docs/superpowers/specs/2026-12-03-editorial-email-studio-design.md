# On-Brand Editorial Email Studio Design

Date: 2026-12-03

## Goal
Upgrade AdonisAgent broadcast and campaign emails from plain paragraphs in a white box to luxury, brand-matched editorial HTML emails (with full-bleed graded clinic photography, structured layouts, highlight callouts, visual gift/feature showcases, and styled CTA buttons) that work cleanly across Gmail, Apple Mail, iOS Mail, and Outlook — both automatically via Adonis and interactively in a live Desktop/Mobile Email Studio.

## Architecture
1. **Pure Email Design Model & Compiler (`app/src/lib/marketing/emailDesignModel.ts` + `emailDesignModel.test.ts`):**
   - Five curated structured layouts: `editorial_hero`, `offer_spotlight`, `gift_guide`, `split_feature`, `personal_letter`.
   - `resolveEmailPalette(designSystem, accentHex)` derives contrast-verified tokens (`>= 4.5:1` WCAG AA) directly from the tenant's Brand Design System (respecting `neverType`, grounds, ink, and accent).
   - `renderDesignedEmail(design, ctx)` compiles bulletproof 600px table-based HTML with inline CSS, responsive mobile stacking, preheader text, safe URL validation, and compliance unsubscribe footer.
   - `renderDesignedEmailText(design, ctx)` builds a matching plain-text multipart fallback.
2. **Per-Campaign Design Persistence (`app/src/lib/marketing/emailDesignStore.ts`):**
   - Stores optional `EmailDesign` per email campaign in tenant `settings` (`email_design_v1:<id>`).
   - Avoids schema migrations and prevents `send.ts` delivery stat updates from overwriting design data.
   - Allows editing design on both `draft` and `scheduled` campaigns (immutable once `sending`/`sent`).
3. **Signed Public Email Media Pipeline (`app/src/lib/marketing/emailMediaToken.ts` + `app/src/app/api/email-media/[token]/route.ts`):**
   - HMAC-signed public image URLs (added to `PUBLIC_API_PREFIXES` in `middleware.ts`) so Gmail and Apple Mail load clinic photos without session cookies.
   - Uses `sharp` to resize to retina JPEG (1200px hero / 640px card) and optionally apply the tenant's Brand Design System photo grade.
4. **AI Email Designer & Hero Photo Generator (`app/src/lib/ai/designEmail.ts`):**
   - Metered via `meteredCreate` (`agentKey: "email_design"`): converts existing subject/copy + Photo Library catalog into a complete validated `EmailDesign`.
   - Optional 1-click brand-styled AI hero image generation via `generatePostImage` (`16:9` aspect ratio).
5. **Send Pipeline, Campaign Kits, and Broadcast Studio UI:**
   - `app/src/lib/marketing/send.ts` renders designed HTML + plain-text automatically whenever a campaign has a saved `EmailDesign` (falling back seamlessly to existing `renderEmailShell` for plain-text emails).
   - `app/src/components/campaigns/CampaignEditor.tsx` + `EmailStudioPanel.tsx` provide a live split-pane Email Studio with 1-click "Design with Adonis", layout switcher, Photo Library picker, AI hero photo button, section controls, and Desktop/Mobile preview.
   - `/marketing/campaigns/[id]` previews designed emails in both List view and the Campaign Calendar modal, with 1-click "Design with Adonis" for existing campaign kit emails.
