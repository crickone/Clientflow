# Corporate Outreach Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a native, approval-gated Corporate Outreach workspace (`Growth -> Corporate outreach`) that discovers nearby local businesses via Google Places, enriches their public websites for corporate emails and context, drafts personalised 1-to-1 email sequences with Adonis, sends on a paced weekday schedule with automatic reply detection and unsubscribe handling, tracks phone-only prospects in a Call List, and promotes interested replies to a dedicated `Corporate & B2B` CRM pipeline board.

**Architecture:** All outreach state lives in four isolated per-tenant SQLite tables (`outreach_campaigns`, `outreach_prospects`, `outreach_messages`, `outreach_suppressions`) under `app/src/lib/outreach/`, keeping cold prospects strictly separated from consumer `leads` and dashboard conversion figures. Pure domain rules (`model.ts`, `presets.ts`) have zero DB/server imports for instant unit testing; IO modules reuse existing Google Places (`lib/research/places.ts`, `spend.ts`), AI metering (`lib/ai/metered.ts`), 1-to-1 email delivery (`lib/email.ts`), HMAC tokens (`lib/signedToken.ts`), Enquiry Intake (`lib/leads/intake.ts`), and the 1-minute dispatch ticker (`lib/dispatch/ticker.ts`).

**Tech Stack:** Next.js 15 App Router (TypeScript), Drizzle ORM + better-sqlite3 (per-tenant SQLite), Google Places API (New) `places:searchText`, Anthropic SDK via `meteredCreate`, `sendEmailForTenant`, Node `tsx` test runner (`npm test -- <file>`).

## Global Constraints

- Design spec: `docs/superpowers/specs/2026-12-07-corporate-outreach-design.md` (commit `b14b39ec`).
- Strict zero-emoji rule in all code, UI labels, email drafts, comments, and commit messages.
- Zero consumer CRM pollution: cold scraped businesses never enter `leads` or `clients` until they reply positively or staff promotes them explicitly via `enquiryArrived({ channel: "corporate_outreach", ... })`.
- Strict approval gate: every prospect selection and every email draft requires human approval before queuing; no unapproved sends.
- Pacing & safety ceilings: weekday `08:30–17:30` `Europe/Dublin`, per-campaign cap `1..30` (default `15`), tenant-wide cap `30/day`, `10 min` minimum spacing between sends per campaign, auto-pause on `3` consecutive send failures, permanent Do-Not-Contact suppression checked at draft, approve, and send time.
- SSRF defense on website enrichment: allow `http:`/`https:` only, DNS-resolve hostnames before fetch and across up to 3 manual redirects, block loopback/RFC1918/link-local/metadata/CGNAT/ULA IPs, 5s timeout, 512 KB byte cap, max 3 pages per business, fence scraped text with `fenceUntrusted` before LLM calls.
- All admin routes and server actions must call `requireAdminPage()` / `requireAdmin()`.
- `npm test -- <file>` accepts one file at a time; run multiple test files in a shell loop.

---

## File Structure

### Created Files
- `app/src/lib/outreach/model.ts` — Pure domain rules (domain normalization, free-webmail check, SSRF IP/URL checks, HTML email/link/summary extraction, corporate inbox ranking, weekday Dublin send window, business-day follow-up scheduling, reply/bounce/opt-out classifier, plain-text email HTML formatter with opt-out footer).
- `app/src/lib/outreach/model.test.ts` — Pure unit tests for `model.ts` (zero DB/Next imports).
- `app/src/lib/outreach/presets.ts` — Pure quick-start local B2B target presets and starter pitch templates.
- `app/src/lib/outreach/token.ts` — Signed HMAC unsubscribe tokens backed by `lib/signedToken.ts`.
- `app/src/lib/outreach/store.ts` — Drizzle CRUD for `outreach_campaigns`, `outreach_prospects`, `outreach_messages`, `outreach_suppressions`, cross-campaign dedupe, suppression checks, and status transitions.
- `app/src/lib/outreach/discover.ts` — Google Places API (New) `places:searchText` discovery metered via `lib/research/spend.ts`, closed-venue + self filtering, radius clamp, and prospect upserts.
- `app/src/lib/outreach/enrich.ts` — SSRF-safe bounded website fetcher (DNS check + redirect guard + 512 KB cap + 5s timeout + max 3 pages) extracting emails, contact URL, social links, and `site_summary`.
- `app/src/lib/outreach/draft.ts` — Grounded 1-to-1 email & follow-up drafting via `meteredCreate` + Studio Memory + business profile + `fenceUntrusted(site_summary)`.
- `app/src/lib/outreach/promote.ts` — Lazy `"Corporate & B2B"` pipeline creation + promotion via `enquiryArrived({ channel: "corporate_outreach", ... })`.
- `app/src/lib/outreach/runner.ts` — 1-minute ticker worker: reply/OOO/bounce/opt-out detection from `email_messages`, follow-up cancellation, and paced weekday sending with caps + auto-pause.
- `app/src/lib/outreach/outreach.test.ts` — Full tenant-DB integration tests covering store, suppression, unsubscribe token, runner pacing, reply detection, and CRM promotion.
- `app/src/app/api/outreach/unsubscribe/route.ts` — Public signed one-click unsubscribe route (`GET /api/outreach/unsubscribe?token=...`).
- `app/src/app/marketing/outreach/actions.ts` — Admin-gated server actions for creating/updating campaigns, running discovery/enrichment, selecting/skipping prospects, drafting/editing/approving emails, pausing/resuming, updating Call List status/notes, promoting to CRM, and managing suppressions.
- `app/src/app/marketing/outreach/page.tsx` — Admin Corporate Outreach Hub (`/marketing/outreach`).
- `app/src/app/marketing/outreach/[id]/page.tsx` — Admin Campaign Workspace (`/marketing/outreach/[id]`).
- `app/src/components/outreach/OutreachHubClient.tsx` — Interactive hub controls (New campaign modal with quick presets + Do-Not-Contact suppression panel).
- `app/src/components/outreach/OutreachWorkspaceClient.tsx` — Interactive 3-tab campaign workspace (`Discover & Select`, `Draft & Approve`, `Sending & Call List`).
- `app/src/lib/agents/tools.outreach.ts` — Three Adonis tools (`list_outreach_campaigns`, `discover_outreach_prospects`, `draft_outreach_emails`).

### Modified Files
- `app/src/lib/db/schema.ts` — Add Drizzle definitions for the 4 `outreach_*` tables and exported row types.
- `app/src/lib/db/tenant.ts` — Add `CREATE TABLE IF NOT EXISTS` DDL + indexes for the 4 `outreach_*` tables.
- `app/src/lib/research/spend.ts` — Add `textSearch: 4` to `UNIT_COST_CENTS`.
- `app/src/lib/leads/intake.ts` — Add `"corporate_outreach"` `EnquiryChannel` variant routing quietly to an explicit `pipelineId` without consumer welcome/call blasts.
- `app/src/lib/dispatch/ticker.ts` — Invoke `runOutreachTickForTenant(tenantId)` inside `runTenant`.
- `app/src/lib/ui/navStructure.ts` — Add `"outreach"` to `NavIconKey` and `{ href: "/marketing/outreach", label: "Corporate outreach", iconKey: "outreach", adminOnly: true }` under `Growth`.
- `app/src/components/layout/Sidebar.tsx` — Map `outreach: Building2` in `ICONS`.
- `app/src/lib/assistant/tools.ts` — Spread `...OUTREACH_TOOLS` into `TOOL_DEFINITIONS`.
- `app/src/lib/assistant/toolsRegistry.golden.json` — Update golden registry fixture for the 3 new tools (1 write tool: `discover_outreach_prospects`, 2 read/draft tools: `list_outreach_campaigns`, `draft_outreach_emails`).

---

### Task 1: Database Schema & Research Spend Unit Cost

**Files:**
- Modify: `app/src/lib/db/schema.ts:4255-4298`
- Modify: `app/src/lib/db/tenant.ts:3740-3773`
- Modify: `app/src/lib/research/spend.ts:58-63`
- Test: `app/src/lib/research/spend.test.ts`

**Interfaces:**
- Produces: Drizzle tables `outreachCampaigns`, `outreachProspects`, `outreachMessages`, `outreachSuppressions` and types `OutreachCampaign`, `OutreachProspect`, `OutreachMessage`, `OutreachSuppression` in `@/lib/db/schema`; `UNIT_COST_CENTS.textSearch = 4` in `@/lib/research/spend`.

- [ ] **Step 1: Add `textSearch: 4` to `UNIT_COST_CENTS` in `app/src/lib/research/spend.ts`**

Update `UNIT_COST_CENTS` in `app/src/lib/research/spend.ts:58-63`:

```ts
export const UNIT_COST_CENTS: {
  geocode: number;
  nearby: number;
  details: number;
  textSearch: number;
  adlib: number;
} = {
  geocode: 1,
  nearby: 3,
  details: 2,
  textSearch: 4,
  adlib: 0,
};
```

- [ ] **Step 2: Add the four `outreach_*` Drizzle tables to `app/src/lib/db/schema.ts`**

Append after `export type NewAdonisAction = ...` at the bottom of `app/src/lib/db/schema.ts`:

```ts
export const outreachCampaigns = sqliteTable("outreach_campaigns", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  locationQuery: text("location_query").notNull(),
  lat: real("lat"),
  lng: real("lng"),
  radiusKm: integer("radius_km").notNull().default(15),
  keywordsJson: text("keywords_json").notNull().default("[]"),
  offerPitch: text("offer_pitch").notNull().default(""),
  followUpCount: integer("follow_up_count").notNull().default(2),
  followUpGapDays: integer("follow_up_gap_days").notNull().default(4),
  dailySendCap: integer("daily_send_cap").notNull().default(15),
  status: text("status").notNull().default("draft"), // draft | active | paused | complete
  consecutiveFailures: integer("consecutive_failures").notNull().default(0),
  pauseReason: text("pause_reason"),
  pipelineId: integer("pipeline_id"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const outreachProspects = sqliteTable(
  "outreach_prospects",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    campaignId: integer("campaign_id")
      .notNull()
      .references(() => outreachCampaigns.id, { onDelete: "cascade" }),
    placeId: text("place_id").notNull(),
    businessName: text("business_name").notNull(),
    category: text("category").notNull().default(""),
    address: text("address").notNull().default(""),
    distanceKm: real("distance_km"),
    rating: real("rating"),
    reviewCount: integer("review_count"),
    phone: text("phone"),
    websiteUrl: text("website_url"),
    websiteDomain: text("website_domain"),
    googleMapsUrl: text("google_maps_url"),
    email: text("email"),
    emailCandidatesJson: text("email_candidates_json").notNull().default("[]"),
    contactPageUrl: text("contact_page_url"),
    socialLinksJson: text("social_links_json").notNull().default("{}"),
    siteSummary: text("site_summary").notNull().default(""),
    enrichStatus: text("enrich_status").notNull().default("pending"), // pending | enriched | no_email | failed
    enrichError: text("enrich_error"),
    channel: text("channel").notNull().default("email"), // email | call
    status: text("status").notNull().default("discovered"),
    callStatus: text("call_status"), // to_call | left_message | spoke | interested | not_interested
    callNotes: text("call_notes").notNull().default(""),
    promotedLeadId: integer("promoted_lead_id"),
    lastContactedAt: integer("last_contacted_at"),
    repliedAt: integer("replied_at"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => ({
    campaignPlaceUnique: uniqueIndex("uq_outreach_prospects_campaign_place").on(t.campaignId, t.placeId),
    campaignStatusIdx: index("idx_outreach_prospects_campaign_status").on(t.campaignId, t.status),
    domainIdx: index("idx_outreach_prospects_domain").on(t.websiteDomain),
    placeIdx: index("idx_outreach_prospects_place").on(t.placeId),
  }),
);

export const outreachMessages = sqliteTable(
  "outreach_messages",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    campaignId: integer("campaign_id")
      .notNull()
      .references(() => outreachCampaigns.id, { onDelete: "cascade" }),
    prospectId: integer("prospect_id")
      .notNull()
      .references(() => outreachProspects.id, { onDelete: "cascade" }),
    step: integer("step").notNull(), // 1 | 2 | 3
    subject: text("subject").notNull(),
    bodyText: text("body_text").notNull(),
    status: text("status").notNull().default("draft"), // draft | approved | queued | sent | cancelled | failed
    scheduledFor: integer("scheduled_for"),
    sentAt: integer("sent_at"),
    providerMessageId: text("provider_message_id"),
    threadKey: text("thread_key"),
    error: text("error"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => ({
    prospectStepUnique: uniqueIndex("uq_outreach_messages_prospect_step").on(t.prospectId, t.step),
    statusSchedIdx: index("idx_outreach_messages_status_sched").on(t.status, t.scheduledFor),
  }),
);

export const outreachSuppressions = sqliteTable(
  "outreach_suppressions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    email: text("email"),
    domain: text("domain"),
    reason: text("reason").notNull(), // unsubscribed | replied_no | bounced | manual
    sourceProspectId: integer("source_prospect_id"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => ({
    emailIdx: index("idx_outreach_suppressions_email").on(t.email),
    domainIdx: index("idx_outreach_suppressions_domain").on(t.domain),
  }),
);

export type OutreachCampaign = typeof outreachCampaigns.$inferSelect;
export type OutreachProspect = typeof outreachProspects.$inferSelect;
export type OutreachMessage = typeof outreachMessages.$inferSelect;
export type OutreachSuppression = typeof outreachSuppressions.$inferSelect;
```

- [ ] **Step 3: Add `CREATE TABLE IF NOT EXISTS` DDL + indexes to `app/src/lib/db/tenant.ts`**

Append inside the final `sqlite.exec(...)` block of `ensureTenantTables` in `app/src/lib/db/tenant.ts`:

```sql
    CREATE TABLE IF NOT EXISTS outreach_campaigns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      location_query TEXT NOT NULL,
      lat REAL,
      lng REAL,
      radius_km INTEGER NOT NULL DEFAULT 15,
      keywords_json TEXT NOT NULL DEFAULT '[]',
      offer_pitch TEXT NOT NULL DEFAULT '',
      follow_up_count INTEGER NOT NULL DEFAULT 2,
      follow_up_gap_days INTEGER NOT NULL DEFAULT 4,
      daily_send_cap INTEGER NOT NULL DEFAULT 15,
      status TEXT NOT NULL DEFAULT 'draft',
      consecutive_failures INTEGER NOT NULL DEFAULT 0,
      pause_reason TEXT,
      pipeline_id INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS outreach_prospects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campaign_id INTEGER NOT NULL REFERENCES outreach_campaigns(id) ON DELETE CASCADE,
      place_id TEXT NOT NULL,
      business_name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      distance_km REAL,
      rating REAL,
      review_count INTEGER,
      phone TEXT,
      website_url TEXT,
      website_domain TEXT,
      google_maps_url TEXT,
      email TEXT,
      email_candidates_json TEXT NOT NULL DEFAULT '[]',
      contact_page_url TEXT,
      social_links_json TEXT NOT NULL DEFAULT '{}',
      site_summary TEXT NOT NULL DEFAULT '',
      enrich_status TEXT NOT NULL DEFAULT 'pending',
      enrich_error TEXT,
      channel TEXT NOT NULL DEFAULT 'email',
      status TEXT NOT NULL DEFAULT 'discovered',
      call_status TEXT,
      call_notes TEXT NOT NULL DEFAULT '',
      promoted_lead_id INTEGER,
      last_contacted_at INTEGER,
      replied_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_outreach_prospects_campaign_place ON outreach_prospects(campaign_id, place_id);
    CREATE INDEX IF NOT EXISTS idx_outreach_prospects_campaign_status ON outreach_prospects(campaign_id, status);
    CREATE INDEX IF NOT EXISTS idx_outreach_prospects_domain ON outreach_prospects(website_domain);
    CREATE INDEX IF NOT EXISTS idx_outreach_prospects_place ON outreach_prospects(place_id);

    CREATE TABLE IF NOT EXISTS outreach_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campaign_id INTEGER NOT NULL REFERENCES outreach_campaigns(id) ON DELETE CASCADE,
      prospect_id INTEGER NOT NULL REFERENCES outreach_prospects(id) ON DELETE CASCADE,
      step INTEGER NOT NULL,
      subject TEXT NOT NULL,
      body_text TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      scheduled_for INTEGER,
      sent_at INTEGER,
      provider_message_id TEXT,
      thread_key TEXT,
      error TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_outreach_messages_prospect_step ON outreach_messages(prospect_id, step);
    CREATE INDEX IF NOT EXISTS idx_outreach_messages_status_sched ON outreach_messages(status, scheduled_for);

    CREATE TABLE IF NOT EXISTS outreach_suppressions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT,
      domain TEXT,
      reason TEXT NOT NULL,
      source_prospect_id INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_outreach_suppressions_email ON outreach_suppressions(email);
    CREATE INDEX IF NOT EXISTS idx_outreach_suppressions_domain ON outreach_suppressions(domain);
```

- [ ] **Step 4: Run spend test to confirm schema & spend compile cleanly**

Run: `(cd app && npm test -- src/lib/research/spend.test.ts)`
Expected: PASS.

- [ ] **Step 5: Commit Task 1**

```bash
git add app/src/lib/db/schema.ts app/src/lib/db/tenant.ts app/src/lib/research/spend.ts
git commit -m "Add corporate outreach tenant schema tables and Places textSearch cost"
```

---

### Task 2: Pure Outreach Domain Model, Presets & Unit Tests

**Files:**
- Create: `app/src/lib/outreach/model.ts`
- Create: `app/src/lib/outreach/presets.ts`
- Test: `app/src/lib/outreach/model.test.ts`

**Interfaces:**
- Produces in `model.ts`:
  - `OUTREACH_HARD_DAILY_CAP = 30`, `OUTREACH_SPACING_MS = 10 * 60 * 1000`, `OUTREACH_MAX_CONSECUTIVE_FAILURES = 3`
  - `normalizeDomain(input: string | null | undefined): string | null`
  - `normalizeEmail(input: string | null | undefined): string | null`
  - `isFreeWebmailDomain(domain: string | null | undefined): boolean`
  - `suppressionKeysForEmail(email: string): { email: string; domain: string | null }`
  - `validatePublicUrl(rawUrl: string): { ok: true; url: URL } | { ok: false; reason: string }`
  - `isPrivateOrReservedIp(ip: string): boolean`
  - `extractWebsiteIntel(html: string, baseUrl: string): { emails: string[]; contactUrls: string[]; aboutUrls: string[]; socialLinks: { instagram?: string; facebook?: string; linkedin?: string }; summaryText: string }`
  - `rankCorporateEmails(emails: readonly string[], websiteDomain: string | null): string[]`
  - `isWithinBusinessSendWindow(nowMs: number, timeZone?: string): boolean`
  - `addBusinessDaysMs(fromMs: number, businessDays: number, timeZone?: string): number`
  - `classifyInboundReply(input: { fromEmail: string; subject: string; bodyText: string; isAutoReplyFlag?: boolean }): "bounce" | "ooo" | "opt_out" | "human_reply"`
  - `renderOutreachEmail(input: { bodyText: string; businessName: string; unsubscribeUrl: string | null }): { text: string; html: string }`
- Produces in `presets.ts`:
  - `OUTREACH_PRESETS: readonly OutreachPreset[]`

- [ ] **Step 1: Write `app/src/lib/outreach/model.test.ts` first (TDD)**

Create `app/src/lib/outreach/model.test.ts` testing:
1. `normalizeDomain` strips protocol, `www.`, path, port, and lowercases (`"https://WWW.AcmeLaw.ie/contact?a=1"` -> `"acmelaw.ie"`).
2. `suppressionKeysForEmail` suppresses both `email` + `domain` for corporate addresses (`"info@acmelaw.ie"` -> `{ email: "info@acmelaw.ie", domain: "acmelaw.ie" }`) and `email` ONLY for free webmail (`"john@gmail.com"` -> `{ email: "john@gmail.com", domain: null }`).
3. `validatePublicUrl` rejects `file://`, `ftp://`, `http://localhost`, `http://127.0.0.1`, `http://169.254.169.254`, `http://10.0.0.5`, `http://[::1]` and accepts `https://acmelaw.ie/about`.
4. `isPrivateOrReservedIp` flags `127.0.0.1`, `10.1.2.3`, `172.16.0.1`, `192.168.1.1`, `169.254.169.254`, `100.64.0.1`, `::1`, `fc00::1`, `fe80::1`, `::ffff:127.0.0.1` and allows `93.184.216.34` and `2606:2800:220:1::1`.
5. `extractWebsiteIntel` pulls `mailto:` and body emails, ignores `logo@2x.png`, `noreply@acmelaw.ie`, `abc@sentry.io`, extracts `/contact` and `/about` same-origin links, extracts Instagram/LinkedIn/Facebook links, strips `<script>`/`<style>` from `summaryText`, and caps `summaryText` at 600 chars.
6. `rankCorporateEmails` prefers `hr@acmelaw.ie` > `info@acmelaw.ie` > `sarah@acmelaw.ie` > `acmelaw@gmail.com`.
7. `isWithinBusinessSendWindow` returns `true` for Monday 10:00 Dublin, `false` for Monday 07:30 Dublin, `false` for Monday 18:00 Dublin, `false` for Saturday 11:00 Dublin.
8. `addBusinessDaysMs` skips Saturday and Sunday (Thursday + 2 business days = Monday).
9. `classifyInboundReply` detects `"mailer-daemon@googlemail.com"` as `"bounce"`, `isAutoReplyFlag: true` as `"ooo"`, `"Please remove us from your list"` as `"opt_out"`, and `"Sounds interesting, can you send pricing?"` as `"human_reply"`.
10. `renderOutreachEmail` escapes HTML entities, converts paragraphs cleanly, and appends the opt-out line with clickable link when `unsubscribeUrl` is set.

- [ ] **Step 2: Run test to verify it fails before implementation**

Run: `(cd app && npm test -- src/lib/outreach/model.test.ts)`
Expected: FAIL (cannot find module `./model`).

- [ ] **Step 3: Implement `app/src/lib/outreach/model.ts` and `app/src/lib/outreach/presets.ts`**

Implement every exported symbol cleanly in `app/src/lib/outreach/model.ts` (zero imports other than `localDateAndTime` from `@/lib/adonis/morningBriefModel` — wait: check that `morningBriefModel.ts` has zero DB/server imports; confirmed earlier, it only imports `type { TodayCounts }`, so it runs DB-free under `tsx`).
Implement `OUTREACH_PRESETS` in `app/src/lib/outreach/presets.ts` with 5 practical presets:
- `Local Offices & Professional Services` (`["accounting firm", "solicitors", "architects", "software company"]`)
- `Sports & GAA Clubs` (`["GAA club", "rugby club", "running club", "athletics club"]`)
- `Physios & Allied Health` (`["physiotherapist", "osteopath", "chiropractor", "sports massage"]`)
- `Hotels & Hospitality` (`["hotel", "golf club", "spa resort"]`)
- `Construction & Local Trades` (`["construction company", "engineering firm", "electrical contractor"]`)

- [ ] **Step 4: Run `model.test.ts` to verify all checks pass**

Run: `(cd app && npm test -- src/lib/outreach/model.test.ts)`
Expected: PASS.

- [ ] **Step 5: Commit Task 2**

```bash
git add app/src/lib/outreach/model.ts app/src/lib/outreach/presets.ts app/src/lib/outreach/model.test.ts
git commit -m "Add pure corporate outreach domain model, presets, and unit tests"
```

---

### Task 3: Outreach Store, Suppression, Signed Unsubscribe Token & Public Route

**Files:**
- Create: `app/src/lib/outreach/token.ts`
- Create: `app/src/lib/outreach/store.ts`
- Create: `app/src/app/api/outreach/unsubscribe/route.ts`

**Interfaces:**
- Consumes: `@/lib/db`, `@/lib/signedToken`, `./model`
- Produces in `token.ts`:
  - `signOutreachUnsubscribeToken(claim: { tenantId: number; prospectId: number; email: string }): string | null`
  - `readOutreachUnsubscribeToken(token: string): { tenantId: number; prospectId: number; email: string } | null`
- Produces in `store.ts`:
  - `createOutreachCampaign`, `getOutreachCampaign`, `listOutreachCampaigns`, `updateOutreachCampaign`, `deleteOutreachCampaign`
  - `upsertOutreachProspect`, `getOutreachProspect`, `listOutreachProspects`, `updateOutreachProspect`, `selectOutreachProspects`, `skipOutreachProspects`, `listPriorContactedKeys`
  - `saveDraftMessages`, `listCampaignMessages`, `listProspectMessages`, `updateMessageDraft`, `approveProspectMessages`, `approveAllDraftedInCampaign`, `cancelPendingProspectMessages`, `promoteNextFollowUp`, `markMessageSent`, `markMessageFailed`, `countSentTodayForCampaign`, `countSentTodayForTenant`, `lastSentAtForCampaign`
  - `isSuppressed`, `addSuppression`, `removeSuppression`, `listSuppressions`
  - `getOutreachHubStats`

- [ ] **Step 1: Implement `app/src/lib/outreach/token.ts`**

Uses `signTokenPayload({ k: "outreach_unsub", t: tenantId, p: prospectId, e: normalizedEmail })` and `readTokenPayload(token)` validating `k === "outreach_unsub"`, positive integer `t`/`p`, and valid normalized email `e`. Never throws on verify.

- [ ] **Step 2: Implement `app/src/lib/outreach/store.ts`**

Implements all Drizzle CRUD and atomic state transitions:
- `approveProspectMessages(prospectId)`: verifies prospect is not suppressed and has a valid `email`, moves Step 1 from `draft` -> `queued` with `scheduledFor = nowMs`, moves Steps 2–3 from `draft` -> `approved` with `scheduledFor = null`, updates prospect `status = "approved"`.
- `promoteNextFollowUp(prospectId, completedStep, sentAtMs, gapDays)`: finds step `completedStep + 1` in status `"approved"`, computes `scheduledFor = addBusinessDaysMs(sentAtMs, gapDays)`, sets `status = "queued"`.
- `addSuppression({ email, domain, reason, sourceProspectId })`: uses `suppressionKeysForEmail` when `email` is provided so free webmail suppresses email-only while corporate domains suppress both email and domain; cancels any pending `draft`/`approved`/`queued` messages for matching prospects and marks them `unsubscribed` (or `bounced` when `reason === "bounced"`).
- `listPriorContactedKeys(excludeCampaignId)`: returns sets of `placeId` and `websiteDomain` from prospects in other campaigns that have `lastContactedAt != null` or `status IN ('sent', 'sending', 'replied', 'promoted', 'unsubscribed', 'bounced')`.

- [ ] **Step 3: Implement `app/src/app/api/outreach/unsubscribe/route.ts`**

`GET /api/outreach/unsubscribe?token=...`:
- Reads `token` query param and verifies via `readOutreachUnsubscribeToken(token)`.
- Invalid/missing token returns HTTP `400` with clean plain HTML.
- Valid token enters `runWithTenant(claim.tenantId, ...)` and calls `addSuppression({ email: claim.email, reason: "unsubscribed", sourceProspectId: claim.prospectId })`, returning HTTP `200` with a minimal confirmation HTML page (`"You've been unsubscribed. We will not email this address again."`).

- [ ] **Step 4: Verify compilation**

Run: `(cd app && npx tsc --noEmit)`
Expected: zero errors in new files.

- [ ] **Step 5: Commit Task 3**

```bash
git add app/src/lib/outreach/token.ts app/src/lib/outreach/store.ts app/src/app/api/outreach/unsubscribe/route.ts
git commit -m "Add corporate outreach store, suppression rules, and signed unsubscribe route"
```

---

### Task 4: Google Places Discovery & SSRF-Safe Website Enricher

**Files:**
- Create: `app/src/lib/outreach/discover.ts`
- Create: `app/src/lib/outreach/enrich.ts`

**Interfaces:**
- Consumes: `lib/research/places.ts` (`placesConfigured`, `geocodeAddress`), `lib/research/spend.ts` (`assertUnderResearchCap`, `recordResearchSpend`, `UNIT_COST_CENTS`), `lib/research/distance.ts` (`haversineKm`), `lib/research/discovery.ts` (`isSameBusiness`), `lib/businessProfile.ts`, `lib/jobs/queueModel.ts` (`runWithConcurrency`), `./model`, `./store`.
- Produces:
  - `discoverBusinessesForCampaign(campaignId: number): Promise<{ ok: true; discovered: number; newCount: number; skippedClosed: number; cappedKeywords: number } | { ok: false; error: string }>`
  - `enrichProspectById(prospectId: number): Promise<{ ok: boolean; email: string | null; channel: "email" | "call"; error?: string }>`
  - `enrichPendingProspectsForCampaign(campaignId: number, limit?: number): Promise<{ enriched: number; emailReady: number; callList: number; failed: number }>`

- [ ] **Step 1: Implement `app/src/lib/outreach/discover.ts`**

- Checks `placesConfigured()`.
- Loads campaign via `getOutreachCampaign(campaignId)`.
- If `lat`/`lng` are null, calls `assertUnderResearchCap(tenantId)` + `geocodeAddress(campaign.locationQuery)` + `recordResearchSpend(tenantId, UNIT_COST_CENTS.geocode, "geocode")` and saves `lat`/`lng` on the campaign.
- Loops over `keywords` (max 8): calls `assertUnderResearchCap(tenantId)` -> `POST https://places.googleapis.com/v1/places:searchText` with `X-Goog-Api-Key` and field mask `places.id,places.displayName,places.formattedAddress,places.location,places.primaryTypeDisplayName,places.rating,places.userRatingCount,places.nationalPhoneNumber,places.websiteUri,places.googleMapsUri,places.businessStatus`, `pageSize: 20`, `locationBias: { circle: { center: { latitude, longitude }, radius: Math.min(radiusKm, 50) * 1000 } }` -> `recordResearchSpend(tenantId, UNIT_COST_CENTS.textSearch, "textSearch")`.
- Filters out non-`OPERATIONAL` businesses, self via `isSameBusiness` against `getBusinessProfile()`, and places farther than `radiusKm` via `haversineKm`.
- Upserts each kept place into `outreach_prospects` (`channel = websiteUri ? "email" : "call"`, `status = websiteUri ? "discovered" : "call_list"`, `callStatus = websiteUri ? null : "to_call"`).
- Never throws: catches `ResearchCapError` and network failures into `{ ok: false, error }`.

- [ ] **Step 2: Implement `app/src/lib/outreach/enrich.ts`**

- Helper `safeFetchHtml(rawUrl: string)`:
  1. Calls `validatePublicUrl(rawUrl)`.
  2. Resolves hostname via `dns.lookup(url.hostname, { all: true })` and rejects if any returned address fails `isPrivateOrReservedIp(addr.address)`.
  3. Performs `fetch(url.toString(), { redirect: "manual", signal: AbortSignal.timeout(5_000), headers: { "User-Agent": "AdonisAgent/1.0 (+https://adonisagent.ie)", Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1" } })`.
  4. Follows up to 3 redirects manually, re-running `validatePublicUrl` + DNS IP check on every hop.
  5. Verifies `Content-Type` includes `text/html` or `text/plain` or `application/xhtml`.
  6. Reads response stream incrementally, aborting and keeping partial text once `512 * 1024` bytes are read.
- For a prospect with `websiteUrl`:
  1. Fetches homepage -> `extractWebsiteIntel(html, finalUrl)`.
  2. Fetches at most 1 contact page (`contactUrls[0]`) and 1 about page (`aboutUrls[0]`), skipping if same URL as homepage.
  3. Merges discovered emails, social links, contact URL, and builds `siteSummary` (capped at 600 chars).
  4. Ranks emails with `rankCorporateEmails(allEmails, websiteDomain)`.
  5. Updates `outreach_prospects`: if ranked email exists -> `email = ranked[0]`, `emailCandidatesJson = JSON.stringify(ranked)`, `enrichStatus = "enriched"`, `channel = "email"`; else -> `enrichStatus = "no_email"`, `channel = "call"`, `status = "call_list"`, `callStatus = "to_call"`.
- `enrichPendingProspectsForCampaign(campaignId, limit = 40)` runs `runWithConcurrency(pending, 4, ...)` so 20–40 local websites enrich in ~4–8 seconds without hammering memory or sockets.

- [ ] **Step 3: Verify typecheck**

Run: `(cd app && npx tsc --noEmit)`
Expected: zero errors.

- [ ] **Step 4: Commit Task 4**

```bash
git add app/src/lib/outreach/discover.ts app/src/lib/outreach/enrich.ts
git commit -m "Add Google Places local business discovery and SSRF-safe website enricher"
```

---

### Task 5: Adonis AI Drafting & Corporate CRM Promotion

**Files:**
- Create: `app/src/lib/outreach/draft.ts`
- Create: `app/src/lib/outreach/promote.ts`
- Modify: `app/src/lib/leads/intake.ts:61-145,250-350`

**Interfaces:**
- Consumes: `lib/ai/metered.ts` (`meteredCreate`), `lib/ai/client.ts` (`MODELS`), `lib/adonis/studioMemory.ts` (`readStudioMemory`), `lib/businessProfile.ts`, `lib/agents/toolKit.ts` (`fenceUntrusted`), `lib/pipeline/pipelineRepo.ts` (`listPipelines`, `createPipeline`), `lib/leads/intake.ts` (`enquiryArrived`).
- Produces:
  - `draftEmailsForProspect(campaignId: number, prospectId: number, tenantId: number): Promise<{ ok: true; steps: number } | { ok: false; error: string }>`
  - `draftEmailsForSelectedProspects(campaignId: number, tenantId: number): Promise<{ drafted: number; skipped: number; errors: string[] }>`
  - `ensureCorporatePipeline(): number`
  - `promoteProspectToCrm(prospectId: number, opts?: { reason?: string; replySnippet?: string }): Promise<{ ok: true; leadId: number; pipelineId: number; created: boolean } | { ok: false; error: string }>`

- [ ] **Step 1: Add `"corporate_outreach"` channel to `app/src/lib/leads/intake.ts`**

- Add `| "corporate_outreach"` to `EnquiryChannel`.
- Add union branch `| { channel: "corporate_outreach"; outreachProspectId: number; pipelineId: number }` to `Enquiry`.
- Handle `case "corporate_outreach":` cleanly in `enquiryArrived`:
  - `source = "corporate_outreach"`, `sourceLeadId = "outreach:${e.outreachProspectId}"`, `pipelineId = e.pipelineId`.
  - Uses `upsertLead` (or `importPlacement` / quiet placement so consumer auto-welcomes and outbound consumer voice calls are NOT triggered for B2B prospects — staff already has an active email/phone conversation with them!). Let's check `intake.ts`'s `voucher_sale` / `manual` pattern and mirror its exact quiet placement so zero consumer auto-blasts fire.

- [ ] **Step 2: Implement `app/src/lib/outreach/promote.ts`**

- `ensureCorporatePipeline()`: looks for an existing pipeline named `"Corporate & B2B"` (case-insensitive) via `listPipelines()`; if none exists, creates it via `createPipeline({ name: "Corporate & B2B" })`. Also saves `pipelineId` onto the `outreach_campaigns` row if unset.
- `promoteProspectToCrm(prospectId, opts)`:
  - Loads prospect + campaign. If `prospect.promotedLeadId` already exists, returns `{ ok: true, leadId: prospect.promotedLeadId, pipelineId, created: false }`.
  - Calls `enquiryArrived({ channel: "corporate_outreach", outreachProspectId: prospect.id, pipelineId, person: { fullName: prospect.businessName, email: prospect.email, phone: prospect.phone }, campaign: campaign.name, notes: formattedNotes })`.
  - Persists `promotedLeadId` on `outreach_prospects` (and sets `status = "promoted"` if coming from `call_list`, preserving `"replied"` if coming from email reply).

- [ ] **Step 3: Implement `app/src/lib/outreach/draft.ts`**

- Loads campaign, prospect, business profile (`getBusinessProfile()`), and Studio Memory (`readStudioMemory()`).
- Refuses suppressed prospects or prospects without a valid email.
- Calls `meteredCreate` (`{ tenantId, agentKey: "marketing" }`, model `MODELS.sonnet` or `MODELS.haiku` — `MODELS.sonnet` for crisp, human B2B writing) with strict JSON output schema (`{ steps: [{ step, subject, body }] }`) requesting `1 + campaign.followUpCount` steps.
- Prompt rules baked in:
  - Plain, natural 1-to-1 business email from the studio owner/team (zero emojis, zero buzzwords, zero fake flattery).
  - Step 1: 75–120 words, mentions one concrete detail from `fenceUntrusted(siteSummary)` or local proximity (`distanceKm` km away), presents `offerPitch`, ends with one low-friction question.
  - Step 2 & Step 3: 35–65 words, same thread (`Re: <step1 subject>`), brief polite bump without guilt-tripping.
- Persists steps via `saveDraftMessages` and sets `prospect.status = "drafted"`.
- `draftEmailsForSelectedProspects(campaignId, tenantId)` runs up to 3 concurrent drafts via `runWithConcurrency`, catching `AiCapError` early to stop remaining calls cleanly.

- [ ] **Step 4: Run `intake.test.ts` and `tsc --noEmit`**

Run: `(cd app && npx tsc --noEmit)`
Expected: zero errors.

- [ ] **Step 5: Commit Task 5**

```bash
git add app/src/lib/leads/intake.ts app/src/lib/outreach/promote.ts app/src/lib/outreach/draft.ts
git commit -m "Add corporate outreach AI drafting and CRM pipeline promotion"
```

---

### Task 6: Paced Sending & Reply Detection Runner + Integration Tests

**Files:**
- Create: `app/src/lib/outreach/runner.ts`
- Modify: `app/src/lib/dispatch/ticker.ts:30,176-184`
- Test: `app/src/lib/outreach/outreach.test.ts`

**Interfaces:**
- Consumes: `lib/email.ts` (`sendEmailForTenant`, `isEmailConfiguredForTenant`), `lib/leadFlows/autoReply.ts` (`isAutoReply`), `lib/appUrl.ts` (`getAppBaseUrl`), `./model`, `./store`, `./token`, `./promote`.
- Produces:
  - `runOutreachTickForTenant(tenantId: number, opts?: { nowMs?: number; baseUrl?: string; send?: SendEmailFn }): Promise<{ repliesHandled: number; sent: number; pausedCampaigns: number }>`

- [ ] **Step 1: Implement `app/src/lib/outreach/runner.ts`**

Two clean passes inside `runOutreachTickForTenant(tenantId, opts)`:
1. **Pass 1 — Reply, Bounce & Opt-Out Detection (`processOutreachReplies`):**
   - Queries prospects with `status IN ('sending', 'sent')` and `email IS NOT NULL` and `lastContactedAt IS NOT NULL`.
   - For each prospect, checks `email_messages` where `direction = 'in'` and `internal_date > prospect.lastContactedAt` matching `lower(from_email) = prospect.email` OR matching any `threadKey` of the prospect's sent `outreach_messages`.
   - Classifies the newest matching inbound message with `classifyInboundReply({ fromEmail, subject, bodyText, isAutoReplyFlag: isAutoReply(subject, bodyText) })`:
     - `"ooo"` -> ignore (keep follow-ups intact).
     - `"bounce"` -> cancel pending messages, mark prospect `"bounced"`, add suppression (`reason: "bounced"`).
     - `"opt_out"` -> cancel pending messages, mark prospect `"unsubscribed"`, add suppression (`reason: "replied_no"`).
     - `"human_reply"` -> cancel pending messages, mark prospect `"replied"` (`repliedAt`), call `promoteProspectToCrm(prospect.id, { reason: "email_reply", replySnippet })`.
2. **Pass 2 — Paced Weekday Daytime Sending (`dispatchDueOutreachMessages`):**
   - Exits immediately if `!isWithinBusinessSendWindow(nowMs)`.
   - Exits immediately if `countSentTodayForTenant(nowMs) >= OUTREACH_HARD_DAILY_CAP`.
   - Exits immediately if `!isEmailConfiguredForTenant(tenantId)` (unless a test injected a custom `send` function).
   - Walks all campaigns with `status = "active"`:
     - Checks `countSentTodayForCampaign(c.id, nowMs) < Math.min(c.dailySendCap, OUTREACH_HARD_DAILY_CAP)`.
     - Checks spacing: if `lastSentAtForCampaign(c.id)` is within `OUTREACH_SPACING_MS` (10 min), skip this campaign until next eligible tick.
     - Picks the oldest due `outreach_messages` row (`status = "queued"` and `(scheduledFor IS NULL OR scheduledFor <= nowMs)`) for this campaign.
     - Re-checks `isSuppressed(prospect.email, prospect.websiteDomain)` right before sending; if suppressed, cancels the prospect's pending messages and continues.
     - Mints signed unsubscribe link `${baseUrl}/api/outreach/unsubscribe?token=${token}` (if `EMAIL_TOKEN_SECRET` is configured).
     - Renders `{ text, html } = renderOutreachEmail(...)`.
     - If `step > 1`, looks up Step 1's `providerMessageId` / `threadKey` and passes `gmailThread: { inReplyTo, references }`.
     - Calls `send(tenantId, { to: prospect.email, subject, html, text, gmailThread })`.
     - On success: `markMessageSent`, resets `consecutiveFailures = 0`, updates `prospect.lastContactedAt = nowMs`, promotes `step + 1` via `promoteNextFollowUp(prospect.id, msg.step, nowMs, c.followUpGapDays)`, and sets `prospect.status = nextPromoted ? "sending" : "sent"`.
     - On failure: `markMessageFailed`, increments `consecutiveFailures`; at `>= 3`, pauses campaign (`status = "paused"`, `pauseReason = res.error`).
   - Sends at most **1 message per active campaign per tick** (enforcing spacing by construction).

- [ ] **Step 2: Wire `runOutreachTickForTenant` into `app/src/lib/dispatch/ticker.ts`**

Inside `runTenant` right after `completeExpiredCampaigns()`:

```ts
    // Corporate outreach: check inbound email replies/bounces and send at most
    // one paced weekday email per active outreach campaign when due.
    try {
      await runOutreachTickForTenant(tenantId, { baseUrl });
    } catch (err) {
      console.error(`[dispatch] tenant ${tenantId} corporate outreach failed:`, err);
    }
```

- [ ] **Step 3: Write `app/src/lib/outreach/outreach.test.ts`**

Against an isolated scratch tenant DB (same pattern as `marketingQueries.test.ts`):
1. Campaign CRUD + prospect upsert dedupe on `(campaignId, placeId)` + cross-campaign prior-contact flag.
2. Corporate-domain suppression blocks both `info@acmelaw.ie` and `hr@acmelaw.ie`, while free-webmail suppression blocks only `owner@gmail.com` (never `other@gmail.com`).
3. Signed unsubscribe token verifies valid payload, rejects tampered signature, and suppresses + cancels future queued steps.
4. Runner outside weekday business hours (Saturday / 21:00 Monday) sends `0` messages.
5. Runner inside weekday business hours (Tuesday 10:00 Dublin) sends Step 1, enforces 10-minute spacing on immediate second tick, promotes Step 2 scheduled `+4` business days later, and enforces `dailySendCap`.
6. Auto-pause trips after 3 consecutive send failures and sets `pauseReason`.
7. Reply detection ignores OOO auto-reply, cancels Step 2 + suppresses on bounce or opt-out reply, and on real human reply cancels Step 2, sets `status = "replied"`, and promotes to `"Corporate & B2B"` pipeline board (idempotently, zero duplicate leads on repeat tick).

- [ ] **Step 4: Run `outreach.test.ts` and `dispatch.test.ts`**

Run: `(cd app && npm test -- src/lib/outreach/outreach.test.ts && npm test -- src/lib/dispatch/dispatch.test.ts)`
Expected: PASS.

- [ ] **Step 5: Commit Task 6**

```bash
git add app/src/lib/outreach/runner.ts app/src/lib/outreach/outreach.test.ts app/src/lib/dispatch/ticker.ts
git commit -m "Add paced corporate outreach runner, reply detection, and integration tests"
```

---

### Task 7: Corporate Outreach UI, Server Actions & Sidebar Navigation

**Files:**
- Modify: `app/src/lib/ui/navStructure.ts:3-45,87-100`
- Modify: `app/src/components/layout/Sidebar.tsx:1-60,180-217`
- Create: `app/src/app/marketing/outreach/actions.ts`
- Create: `app/src/components/outreach/OutreachHubClient.tsx`
- Create: `app/src/components/outreach/OutreachWorkspaceClient.tsx`
- Create: `app/src/app/marketing/outreach/page.tsx`
- Create: `app/src/app/marketing/outreach/[id]/page.tsx`

**Interfaces:**
- Consumes: `./store`, `./discover`, `./enrich`, `./draft`, `./promote`, `./presets`, `@/lib/auth` (`requireAdminPage`, `requireAdmin`), `@/lib/email` (`getEmailProviderForTenant`), `@/lib/research/places` (`placesConfigured`).

- [ ] **Step 1: Register `Corporate outreach` in `navStructure.ts` and `Sidebar.tsx`**

- Add `"outreach"` to `NavIconKey` in `app/src/lib/ui/navStructure.ts`.
- Add `{ href: "/marketing/outreach", label: "Corporate outreach", iconKey: "outreach", adminOnly: true }` under `Growth` right after `Campaign kits`.
- Import `Building2` from `lucide-react` in `app/src/components/layout/Sidebar.tsx` and map `outreach: Building2` in `ICONS`.

- [ ] **Step 2: Create `app/src/app/marketing/outreach/actions.ts`**

Admin-gated (`await requireAdmin()` at the top of every action) server actions returning clean `{ ok: true, ... } | { ok: false, error: string }`:
- `createOutreachCampaignAction`
- `updateOutreachCampaignAction`
- `deleteOutreachCampaignAction`
- `discoverAndEnrichAction` (runs `discoverBusinessesForCampaign` then `enrichPendingProspectsForCampaign`)
- `setProspectSelectionAction` (bulk select / skip prospects or switch channel / override email)
- `draftSelectedProspectsAction` (runs `draftEmailsForSelectedProspects`)
- `regenerateProspectDraftAction` (re-drafts one prospect)
- `saveMessageDraftAction` (inline subject/body edit)
- `approveProspectAction` & `approveAllDraftedAction`
- `setCampaignSendingStatusAction` (`active` / `paused` / `complete`)
- `markProspectRepliedAction` (manual reply mark + CRM promotion for Resend-only tenants)
- `updateCallProspectAction` (updates `callStatus` + `callNotes`)
- `promoteProspectAction` (promotes call-list or replied prospect to `"Corporate & B2B"` pipeline)
- `addSuppressionAction` & `removeSuppressionAction`

- [ ] **Step 3: Build `OutreachHubClient.tsx` and `app/src/app/marketing/outreach/page.tsx`**

Clean dark/light token-native UI matching `/marketing/campaigns`:
- KPI strip (Active campaigns, Contacted this week, Replies, Call list open).
- Quick **New outreach campaign** dialog pre-filled with studio town/address and one-click preset buttons (*Local Offices*, *Sports & GAA Clubs*, *Physios*, *Hotels*, *Construction*).
- Campaign table linking to `/marketing/outreach/[id]` with status badge, prospect counts, sent/replied stats, and delete option.
- Collapsible/tabbed **Do-Not-Contact** suppression list with manual add (`email` or `domain`) and delete.
- Clear setup hint if `GOOGLE_PLACES_API_KEY` or email sender is not configured.

- [ ] **Step 4: Build `OutreachWorkspaceClient.tsx` and `app/src/app/marketing/outreach/[id]/page.tsx`**

3 clean tabs matching the spec:
1. **Discover & Select:** Location, radius (`5–50 km`), keyword chips, **Find & enrich local businesses** button, filter pills (`All | Email ready | Call list | Already contacted`), selectable prospect rows with distance, Google rating, email candidate picker/input, website summary snippet, and **Draft emails for selected** CTA.
2. **Draft & Approve:** Editable campaign pitch & cadence card (`followUpCount`, `followUpGapDays`, `dailySendCap`), expandable prospect cards showing Step 1 / 2 / 3 with inline subject & body editing, **Regenerate**, **Skip**, **Approve**, plus top-bar **Approve all drafted** and **Start / Pause sending**. Non-blocking mailbox banner when Gmail/IMAP is not connected (Resend-only).
3. **Sending & Call List:** Live pacing status (`sentToday / dailySendCap`, weekday 08:30–17:30 status, pause reason banner if auto-paused), email sequence progress table with **Mark replied**, **Promote to CRM** (or link to CRM lead), and **Suppress** buttons, plus the **Call List** table with `tel:` dial link, website / contact-page link, Google Maps link, outcome selector, inline call notes, and **Promote to CRM**.

- [ ] **Step 5: Verify `next typegen` and `tsc --noEmit`**

Run: `(cd app && npx next typegen && npx tsc --noEmit)`
Expected: zero TypeScript errors.

- [ ] **Step 6: Commit Task 7**

```bash
git add \
  app/src/lib/ui/navStructure.ts \
  app/src/components/layout/Sidebar.tsx \
  app/src/app/marketing/outreach/actions.ts \
  app/src/app/marketing/outreach/page.tsx \
  'app/src/app/marketing/outreach/[id]/page.tsx' \
  app/src/components/outreach/OutreachHubClient.tsx \
  app/src/components/outreach/OutreachWorkspaceClient.tsx
git commit -m "Add Corporate Outreach hub, 3-tab campaign workspace, and Growth nav link"
```

---

### Task 8: Adonis Chat Tools, Golden Registry Sync, Final Build & Verification

**Files:**
- Create: `app/src/lib/agents/tools.outreach.ts`
- Modify: `app/src/lib/assistant/tools.ts:28-35,125-140`
- Modify: `app/src/lib/assistant/toolsRegistry.golden.json`

**Interfaces:**
- Produces: `OUTREACH_TOOLS: readonly ToolDefinition[]` containing:
  1. `list_outreach_campaigns` (READ, category `"leads"`)
  2. `discover_outreach_prospects` (WRITE-gated with `write: { label: "Discover local businesses", summarize: ... }`, category `"leads"`)
  3. `draft_outreach_emails` (READ/draft-only — writes `draft` rows only, never sends, category `"leads"`)

- [ ] **Step 1: Create `app/src/lib/agents/tools.outreach.ts`**

Define all three tools via `defineTool`:
- `list_outreach_campaigns`: returns campaigns + prospect/sent/reply/call-list counts + hub URL `/marketing/outreach`.
- `discover_outreach_prospects`: WRITE-gated; creates (or uses `campaignId`) an outreach campaign, calls `discoverBusinessesForCampaign` + `enrichPendingProspectsForCampaign`, returns summary counts and workspace URL `/marketing/outreach/<id>`.
- `draft_outreach_emails`: draft-only; drafts Step 1–3 emails for selected prospects in `campaignId` via `draftEmailsForSelectedProspects`, never queues or sends, returns count drafted + review link `/marketing/outreach/<id>?tab=drafts`.

- [ ] **Step 2: Register `...OUTREACH_TOOLS` in `app/src/lib/assistant/tools.ts` and update `toolsRegistry.golden.json`**

Add `import { OUTREACH_TOOLS } from "@/lib/agents/tools.outreach";` and spread `...OUTREACH_TOOLS` into `TOOL_DEFINITIONS`, then update `app/src/lib/assistant/toolsRegistry.golden.json` (`frozenWriteTools`, `golden`, `fullByTool`, `readSamplesAllFalse`, and `modelTools` names + sha256) so `toolsRegistry.test.ts` passes byte-for-byte.

- [ ] **Step 3: Run all unit, integration, and golden tests**

Run:
```bash
cd app && for f in \
  src/lib/outreach/model.test.ts \
  src/lib/outreach/outreach.test.ts \
  src/lib/research/spend.test.ts \
  src/lib/dispatch/dispatch.test.ts \
  src/lib/assistant/toolsRegistry.test.ts; do
  echo "=== $f ==="
  npm test -- "$f" || exit 1
done
```
Expected: all 5 test suites PASS.

- [ ] **Step 4: Run `next typegen`, `tsc --noEmit`, zero-emoji scan, and `npm run build`**

Run:
```bash
cd app && npx next typegen && npx tsc --noEmit && node -e '
const fs = require("fs");
const cp = require("child_process");
const files = cp.execSync("git diff --name-only HEAD~7..HEAD -- app/src/").toString().trim().split("\n").filter(Boolean);
const re = /\p{Extended_Pictographic}/gu;
const hits = files.flatMap(f => fs.existsSync("../" + f) ? [...fs.readFileSync("../" + f, "utf8").matchAll(re)].map(m => f + ":" + m[0]) : []);
console.log("EMOJIS:", hits);
if (hits.length) process.exit(1);
' && npm run build
```
Expected: zero TypeScript errors, `EMOJIS: []`, clean production build.

- [ ] **Step 5: Commit Task 8 (restore `app/next-env.d.ts` if modified)**

```bash
git checkout -- app/next-env.d.ts 2>/dev/null || true
git add app/src/lib/agents/tools.outreach.ts app/src/lib/assistant/tools.ts app/src/lib/assistant/toolsRegistry.golden.json
git commit -m "Add Adonis corporate outreach chat tools and update golden registry"
```
