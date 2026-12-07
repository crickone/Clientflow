# Corporate Outreach — Design Specification

Date: 2026-12-07
Status: Draft for review

## 1. Goal & Scope

Give gyms, recovery studios, and wellness clinics a native **Corporate Outreach** workspace inside Adonis to discover nearby local businesses (offices, sports clubs, physios, hotels, trades, etc.), enrich their public websites for corporate contact emails and context, draft tailored 1-to-1 emails with Adonis behind strict human approval, send on a conservative weekday schedule, track phone-only prospects in a Call List, and promote interested replies onto a dedicated **Corporate & B2B** CRM pipeline board.

### Explicit Boundaries (Non-Goals for v1)
- **Zero cold consumer scraping:** Only local businesses returned by Google Places and publicly published business websites are collected.
- **Zero pollution of consumer CRM metrics:** Cold scraped businesses never enter `leads` or `clients` until they reply positively or staff clicks **Promote to CRM**.
- **No cold WhatsApp or Voice AI blasting:** Email sequences run over 1-to-1 email; businesses without a discoverable public email move cleanly into a front-desk **Call List**.
- **No paid third-party enrichment dependency in v1:** Built on existing `GOOGLE_PLACES_API_KEY`, existing AI gateway (`meteredCreate`), and existing email infrastructure (`sendEmailForTenant`), while keeping a clean seam (`enrichProspect`) so an optional provider (Hunter/Apollo) can plug in later without touching callers.
- **No fully autonomous unapproved sending:** Every prospect selection and every email draft requires explicit operator approval before queuing.

---

## 2. Data Model (Per-Tenant SQLite)

Four new tables added to `app/src/lib/db/schema.ts` and created idempotently via `CREATE TABLE IF NOT EXISTS` in `app/src/lib/db/tenant.ts`.

### 2.1 `outreach_campaigns`
| Column | Type | Notes |
| --- | --- | --- |
| `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | |
| `name` | `TEXT NOT NULL` | e.g. `"Navan Corporate Wellness Q1"` |
| `location_query` | `TEXT NOT NULL` | Town, address, or Eircode (defaults to studio business profile address) |
| `lat` | `REAL` | Geocoded search centre latitude |
| `lng` | `REAL` | Geocoded search centre longitude |
| `radius_km` | `INTEGER NOT NULL DEFAULT 15` | Clamped `1..50` |
| `keywords_json` | `TEXT NOT NULL DEFAULT '[]'` | JSON `string[]` of target categories/search phrases (max 8 per campaign) |
| `offer_pitch` | `TEXT NOT NULL DEFAULT ''` | Operator's corporate offer, value prop, and CTA |
| `follow_up_count` | `INTEGER NOT NULL DEFAULT 2` | `0`, `1`, or `2` follow-ups after initial email |
| `follow_up_gap_days` | `INTEGER NOT NULL DEFAULT 4` | Business days between steps (`2..14`) |
| `daily_send_cap` | `INTEGER NOT NULL DEFAULT 15` | Per-campaign daily cap (`1..30`) |
| `status` | `TEXT NOT NULL DEFAULT 'draft'` | `draft \| active \| paused \| complete` |
| `consecutive_failures` | `INTEGER NOT NULL DEFAULT 0` | Resets to `0` on any successful send; auto-pauses at `3` |
| `pause_reason` | `TEXT` | Populated on auto-pause (e.g. SMTP error) |
| `pipeline_id` | `INTEGER` | Nullable soft ref to dedicated `pipelines.id` (`Corporate & B2B`) |
| `created_at` | `INTEGER NOT NULL` | Unix epoch ms |
| `updated_at` | `INTEGER NOT NULL` | Unix epoch ms |

### 2.2 `outreach_prospects`
| Column | Type | Notes |
| --- | --- | --- |
| `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | |
| `campaign_id` | `INTEGER NOT NULL REFERENCES outreach_campaigns(id) ON DELETE CASCADE` | |
| `place_id` | `TEXT NOT NULL` | Google Places ID |
| `business_name` | `TEXT NOT NULL` | |
| `category` | `TEXT NOT NULL DEFAULT ''` | Google `primaryTypeDisplayName` or matched keyword |
| `address` | `TEXT NOT NULL DEFAULT ''` | |
| `distance_km` | `REAL` | Great-circle distance from search centre |
| `rating` | `REAL` | Optional Google rating |
| `review_count` | `INTEGER` | Optional Google review count |
| `phone` | `TEXT` | National/international phone from Places |
| `website_url` | `TEXT` | Normalized `https://...` or `http://...` URL |
| `website_domain` | `TEXT` | Normalized apex/host domain (lowercase, no `www.`) for dedupe & suppression |
| `google_maps_url` | `TEXT` | |
| `email` | `TEXT` | Chosen public corporate email (lowercase) |
| `email_candidates_json` | `TEXT NOT NULL DEFAULT '[]'` | JSON `string[]` of all ranked public emails discovered |
| `contact_page_url` | `TEXT` | Best `/contact` page found on the business website |
| `social_links_json` | `TEXT NOT NULL DEFAULT '{}'` | `{ instagram?: string, facebook?: string, linkedin?: string }` |
| `site_summary` | `TEXT NOT NULL DEFAULT ''` | Clean plain-text snippet (max 600 chars) extracted from homepage/about |
| `enrich_status` | `TEXT NOT NULL DEFAULT 'pending'` | `pending \| enriched \| no_email \| failed` |
| `enrich_error` | `TEXT` | Short non-throwing diagnostic if enrichment failed |
| `channel` | `TEXT NOT NULL DEFAULT 'email'` | `email \| call` |
| `status` | `TEXT NOT NULL DEFAULT 'discovered'` | `discovered \| selected \| skipped \| drafted \| approved \| sending \| sent \| replied \| call_list \| promoted \| unsubscribed \| bounced` |
| `call_status` | `TEXT` | Call-list disposition when `channel = 'call'`: `to_call \| left_message \| spoke \| interested \| not_interested` |
| `call_notes` | `TEXT NOT NULL DEFAULT ''` | Staff call notes |
| `promoted_lead_id` | `INTEGER` | Soft ref to `leads.id` once promoted to CRM |
| `last_contacted_at` | `INTEGER` | Epoch ms of most recent sent outreach email |
| `replied_at` | `INTEGER` | Epoch ms when reply was detected |
| `created_at` | `INTEGER NOT NULL` | |
| `updated_at` | `INTEGER NOT NULL` | |

Indexes:
- `UNIQUE (campaign_id, place_id)` — prevents duplicate rows when re-running discovery on a campaign.
- `INDEX (campaign_id, status)` — fast tab filtering and runner queries.
- `INDEX (website_domain)` and `INDEX (place_id)` — fast cross-campaign dedupe checks.

### 2.3 `outreach_messages`
| Column | Type | Notes |
| --- | --- | --- |
| `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | |
| `campaign_id` | `INTEGER NOT NULL REFERENCES outreach_campaigns(id) ON DELETE CASCADE` | |
| `prospect_id` | `INTEGER NOT NULL REFERENCES outreach_prospects(id) ON DELETE CASCADE` | |
| `step` | `INTEGER NOT NULL` | `1` (initial), `2` (follow-up 1), `3` (follow-up 2) |
| `subject` | `TEXT NOT NULL` | |
| `body_text` | `TEXT NOT NULL` | Plain-text body (rendered into clean minimal HTML + text pair on send) |
| `status` | `TEXT NOT NULL DEFAULT 'draft'` | `draft \| approved \| queued \| sent \| cancelled \| failed` |
| `scheduled_for` | `INTEGER` | Earliest epoch ms the runner may send this step |
| `sent_at` | `INTEGER` | Epoch ms when sent |
| `provider_message_id` | `TEXT` | Returned message ID for threading follow-ups (`In-Reply-To` / `References`) |
| `thread_key` | `TEXT` | Matches `email_messages.gmail_thread_id` where available |
| `error` | `TEXT` | Failure detail when `status = 'failed'` |
| `created_at` | `INTEGER NOT NULL` | |
| `updated_at` | `INTEGER NOT NULL` | |

Indexes:
- `UNIQUE (prospect_id, step)` — strictly one message per sequence step per prospect.
- `INDEX (status, scheduled_for)` — fast 1-minute runner polling.

### 2.4 `outreach_suppressions`
| Column | Type | Notes |
| --- | --- | --- |
| `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | |
| `email` | `TEXT` | Normalized lowercase email (nullable if domain-only suppression) |
| `domain` | `TEXT` | Normalized lowercase domain without `www.` (nullable if free-webmail email-only suppression) |
| `reason` | `TEXT NOT NULL` | `unsubscribed \| replied_no \| bounced \| manual` |
| `source_prospect_id` | `INTEGER` | Optional provenance |
| `created_at` | `INTEGER NOT NULL` | |

Indexes:
- `INDEX (email)` and `INDEX (domain)` — fast lookup before drafting, approving, and sending.
- Rule: when suppressing a corporate-domain address (e.g. `info@acmelaw.ie`), suppress both `email` and `domain` so no colleague at `acmelaw.ie` is emailed again; when suppressing a free-webmail address (`gmail.com`, `outlook.com`, `yahoo.com`, `icloud.com`, `hotmail.com`, `eircom.net`, `live.com`), suppress `email` ONLY (never block all of `gmail.com`).

---

## 3. Module Architecture (`app/src/lib/outreach/`)

Each unit has a single clear responsibility, with pure business rules isolated from DB/network IO so they run under the plain `tsx` unit test runner without mocking Next.js or SQLite:

| Module | Purity | Responsibility |
| --- | --- | --- |
| `model.ts` | Pure (zero DB/IO) | Domain normalization, free-webmail detection, SSRF URL/IP validation, HTML email/link/text extraction, corporate inbox ranking, weekday Dublin send-window math, business-day follow-up scheduling, opt-out & bounce text classification, HMAC unsubscribe token signing/verification, plain-text-to-safe-HTML formatting with opt-out footer. |
| `store.ts` | DB (`server-only`) | Drizzle CRUD for campaigns, prospects, messages, and suppressions; cross-campaign prior-contact detection; suppression checks; approval/skip/cancel state transitions. |
| `discover.ts` | Network + DB | Geocodes `location_query` (reusing `geocodeAddress` from `lib/research/places.ts`), runs Google Places API (New) `places:searchText` per keyword (metered via `assertUnderResearchCap` / `recordResearchSpend`), excludes closed venues and self (`isSameBusiness`), enforces radius via `haversineKm`, upserts `outreach_prospects`. |
| `enrich.ts` | Network + DB | Bounded polite website enricher: SSRF-checked fetch (5s timeout, 512 KB cap, max 3 pages/site: homepage + contact + about), extracts ranked emails, social links, contact page URL, and sanitized `site_summary`; routes email-less prospects to `channel = 'call'`. |
| `draft.ts` | AI + DB | Generates Step 1 + follow-up drafts per selected prospect via `meteredCreate` grounded in Studio Memory, business profile, campaign `offer_pitch`, and `fenceUntrusted(site_summary)`. Respects tenant monthly AI cap (`assertAiAllowed`). |
| `promote.ts` | DB | Ensures a tenant has a dedicated `"Corporate & B2B"` pipeline board (created lazily via `createPipeline`), inserts/links a `leads` record (`source: "corporate_outreach"`) for a replied or call-interested prospect, records `promoted_lead_id`, and returns the lead + pipeline link. |
| `runner.ts` | Ticker worker | Called once per minute per tenant inside `runTenant` (`lib/dispatch/ticker.ts`). Runs two bounded passes: (1) reply/bounce/opt-out detection against `email_messages`, and (2) paced daytime sending of due `queued` messages respecting per-campaign cap, tenant-wide 30/day cap, 10-minute spacing, and auto-pause after 3 consecutive send failures. |
| `presets.ts` | Pure | Built-in quick-start search presets (*Local Offices & Professional Services*, *Sports & GAA Clubs*, *Physios & Allied Health*, *Hotels & Hospitality*, *Construction & Trades*) and starter corporate pitch prompts. |

---

## 4. Key Mechanisms & Edge Cases

### 4.1 Discovery via Google Places API (New)
- Endpoint: `POST https://places.googleapis.com/v1/places:searchText`
- Field mask: `places.id,places.displayName,places.formattedAddress,places.location,places.primaryTypeDisplayName,places.rating,places.userRatingCount,places.nationalPhoneNumber,places.websiteUri,places.googleMapsUri,places.businessStatus`
- Request body uses `textQuery: "<keyword> in <location_query>"`, `pageSize: 20`, and `locationBias: { circle: { center: { latitude, longitude }, radius: radiusMeters } }`.
- Post-filter drops any place with `businessStatus !== "OPERATIONAL"` (when present), drops self via `isSameBusiness`, and drops places whose `haversineKm(centre, place) > radiusKm`.
- Cost metering: `UNIT_COST_CENTS.textSearch = 4` (Google Places Text Search Pro/Enterprise list pricing ~$35/1,000 -> rounds conservatively to 4c/call), gated by `assertUnderResearchCap(tenantId)`.

### 4.2 Safe Website Enrichment (SSRF & Reliability)
- Before every HTTP fetch (and on every manual redirect, max 3 hops), resolve DNS via `dns.lookup(..., { all: true })` and reject any IPv4/IPv6 loopback (`127.0.0.0/8`, `::1`), RFC1918 private (`10/8`, `172.16/12`, `192.168/16`), link-local/cloud metadata (`169.254/16`, `fe80::/10`), CGNAT (`100.64/10`), or unique-local (`fc00::/7`) address.
- Only `http:` and `https:` schemes allowed.
- User-Agent identifies cleanly as `AdonisAgent/1.0 (+https://adonisagent.ie)`.
- Streaming byte limit aborts at `512 * 1024` bytes; per-request timeout `5_000 ms`; concurrency limited to `4` prospects in parallel via `runWithConcurrency`.
- Email extraction filters out image extensions (`.png`, `.jpg`, `.svg`, `.webp`), framework/tracker addresses (`sentry.io`, `wixpress.com`, `example.com`, `wordpress.org`), and automated prefixes (`noreply@`, `no-reply@`, `donotreply@`, `mailer-daemon@`, `postmaster@`).
- Corporate inbox priority score:
  1. Role prefix (`hr`, `people`, `wellness`, `wellbeing`, `partnerships`, `sponsorship`, `events`, `marketing`, `office`, `admin`, `reception`, `hello`, `info`, `contact`, `enquiries`, `team`) matching the website's own domain.
  2. Any other address matching the website's own domain.
  3. Any non-junk external address (e.g. published Gmail) as last resort.
- All discovered candidates are saved in `email_candidates_json` so staff can switch the selected email from a dropdown or type an override manually.

### 4.3 Drafting, Approval & Queueing
- Approving a prospect's drafts sets:
  - Step 1 -> `status = 'queued'`, `scheduled_for = now` (eligible for the next weekday daytime slot).
  - Step 2 -> `status = 'approved'`, `scheduled_for = null` (promoted to `queued` with `scheduled_for = step1SentAt + follow_up_gap_days business days` ONLY after Step 1 actually sends, guaranteeing follow-up spacing never compresses if Step 1 waits in the daily queue).
  - Step 3 -> same, promoted only after Step 2 actually sends.
- Re-editing an already-approved draft resets it to `draft` until saved/re-approved (or saves directly when edited in the approval drawer).
- Switching campaign status to `paused` immediately halts all runner sends without cancelling approved drafts; resuming picks up cleanly.

### 4.4 Paced Daytime Sending & Unsubscribe
- Allowed send window: Monday–Friday, `08:30–17:30` in `Europe/Dublin` (using `localDateAndTime` from `lib/adonis/morningBriefModel.ts`).
- Daily caps:
  - Per-campaign sent count today (Europe/Dublin day) < `campaign.daily_send_cap` (default 15, max 30).
  - Tenant-wide sent count today across all outreach campaigns < `30`.
- Spacing: at least `10 minutes` between consecutive sends within the same campaign so sends trickle naturally through the workday rather than bursting.
- Every sent email appends a plain, polite opt-out line containing a signed HMAC link:
  `GET /api/outreach/unsubscribe?token=<base64urlPayload>.<hmacSha256>`
  signed with `EMAIL_TOKEN_SECRET` (payload: `{ tenantId, prospectId, email, domain }`). Visiting the link validates the signature, inserts into `outreach_suppressions`, cancels all remaining queued/approved messages for that prospect and domain, updates prospect status to `unsubscribed`, and renders a minimal confirmation page (no login required).
- Email sender check: before starting/activating a campaign, verifies `isEmailConfiguredForTenant(tenantId)`. If only Resend is configured (no Gmail or IMAP/SMTP mailbox connected), the UI surfaces an informational notice explaining that automatic reply detection requires Gmail or IMAP connected in Settings -> Email and offering a one-click **Mark replied** button per prospect.

### 4.5 Reply Detection & CRM Promotion
- On each tick, `runner.ts` inspects `email_messages` where `direction = 'in'` and `internal_date > prospect.last_contacted_at` for prospects in `status IN ('sending', 'sent')`, matching `lower(from_email) = prospect.email` (or matching `gmail_thread_id = msg.thread_key` when set).
- Bounce detection (e.g. `mailer-daemon`, `postmaster`, `"delivery status notification"`, `"address not found"`): cancels remaining follow-ups, marks prospect `bounced`, adds email to `outreach_suppressions(reason = 'bounced')`.
- Out-of-office detection (`isAutoReply` from `lib/leadFlows/autoReply.ts`): ignored so an automated holiday reply does not falsely trigger `replied` or cancel follow-ups.
- Clear negative/opt-out reply (`unsubscribe`, `remove me`, `take us off`, `not interested`, `stop emailing`): cancels follow-ups, marks `unsubscribed`, adds to `outreach_suppressions(reason = 'replied_no')`.
- All other human replies:
  - Cancels all remaining follow-up steps (`status = 'cancelled'`).
  - Marks prospect `replied` (`replied_at = msg.internalDate`).
  - Calls `promoteProspectToCrm(prospect.id)` which creates (if needed) a dedicated `"Corporate & B2B"` pipeline board, creates/links a lead card on that board (`source = "corporate_outreach"`, name = business name, email, phone, notes containing the campaign name, website, and reply snippet), and links `promoted_lead_id`.

---

## 5. User Interface & Adonis Tools

### 5.1 Routes & Navigation
- Sidebar: `Growth -> Corporate outreach` (`/marketing/outreach`, `adminOnly: true`, new `NavIconKey` `"outreach"` mapped to `Building2` in `Sidebar.tsx`), indexed in `Cmd+K`.
- `/marketing/outreach` — Outreach Hub:
  - Summary KPI strip (Active campaigns, Prospects contacted this week, Replies, Call list remaining).
  - Campaign table (Name, Target area & keywords, Email prospects, Call list, Sent / Replied, Status) + **New outreach campaign** dialog with 1-click quick-start presets.
  - **Do-Not-Contact / Suppressions** drawer/tab to view, manually add a domain/email, or remove a manual entry.
- `/marketing/outreach/[id]` — Campaign Workspace (3 tabs):
  1. **Discover & Select:** Editable target location, radius slider (`5–50 km`), keyword chips, **Find & enrich local businesses** action button (shows progress & clear counts), filterable table (`All | Email ready | Call list | Already contacted`), checkboxes to select/skip prospects, inline email override picker, and site summary preview.
  2. **Draft & Approve:** Campaign pitch/offer card + follow-up cadence settings (`0–2` follow-ups, gap days, daily cap), **Draft emails for selected** button, and expandable prospect draft cards showing Step 1 / 2 / 3 with inline subject/body editing, **Regenerate**, **Skip**, **Approve**, and top-level **Approve all drafted** + **Activate / Pause sending** controls.
  3. **Sending & Call List:** Live sending schedule status (today's sent vs cap, next send window, pause warning if any), prospect sequence progress table (with manual **Mark replied** / **Promote to CRM** / **Suppress** actions), and the **Call List** sub-panel with `tel:` dial links, website/contact-page links, quick call outcome selector, inline call notes, and **Promote to CRM**.

### 5.2 Adonis Chat Tools (`app/src/lib/agents/tools.outreach.ts`)
Registered into the Adonis tool registry alongside campaign tools:
- `list_outreach_campaigns` (READ): returns campaigns, prospect counts, sent/reply totals, and call-list counts.
- `discover_outreach_prospects` (WRITE-gated in `WRITE_TOOLS`): creates or reuses an outreach campaign, runs metered Google Places search + website enrichment, and returns a summary of found email-ready vs phone-only businesses with a link to `/marketing/outreach/[id]`.
- `draft_outreach_emails` (READ/draft-only, matching `draft_campaign_asset` in `tools.campaign.ts` — writes `draft` rows only, never queues or sends): drafts Step 1–3 emails for selected prospects in a campaign and directs the operator to review and approve in `/marketing/outreach/[id]`.

---

## 6. Verification & Testing Plan

1. **Pure unit tests (`app/src/lib/outreach/model.test.ts`):**
   - Domain normalization & free-webmail classification.
   - SSRF host/IP validator (IPv4 private, loopback, metadata `169.254.169.254`, IPv6 loopback/ULA, invalid schemes).
   - HTML email extraction (mailto, plain text, stripping `.png` / `noreply@` / `sentry.io`) and corporate inbox ranking.
   - Weekday `Europe/Dublin` sending window (Mon–Fri 08:30–17:30, weekends excluded, DST transitions) and business-day follow-up scheduling.
   - Reply classifier (human reply vs OOO auto-reply vs hard bounce vs opt-out phrase).
   - HMAC unsubscribe token sign + verify + tamper rejection.
2. **Store & integration tests (`app/src/lib/outreach/outreach.test.ts`):**
   - Isolated scratch tenant DB setup matching `marketingQueries.test.ts`.
   - Campaign CRUD, prospect upsert idempotency (`(campaign_id, place_id)` uniqueness), cross-campaign dedupe flag.
   - Suppression enforcement (domain-wide for corporate domains, email-only for Gmail; blocked from drafting, approving, and sending).
   - Runner pacing: enforces daily cap, 10-minute spacing, weekday hours, follow-up promotion only after prior step sends, auto-pause on 3 consecutive send failures.
   - Reply detection: cancels queued follow-ups on real reply, ignores OOO, suppresses bounces and opt-out replies, promotes human replies to `"Corporate & B2B"` pipeline without duplicating leads.
   - Unsubscribe token flow: adds suppression and cancels future queued steps.
3. **Build & regression checks:**
   - `npx next typegen && npx tsc --noEmit && npm run build`
   - Full emoji scan across all new/modified files (`0` emojis).
