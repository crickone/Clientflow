# AdonisAgent domain glossary

Terms the code and architecture reviews use. One meaning each.

## Money recording
The one module every money event goes through: a payment taken (cash, card, bank transfer), an online order paid, a gift voucher sold, a prepaid session or voucher redeemed, a refund. It writes the record and runs everything that must follow: the receipt number, the lead's move to won, the Meta conversion-lead stage, the activity entry and the receipt email. Callers never write a payment row themselves.

## Money received
Payments by cash, card, bank transfer, Stripe card, or GoCardless Direct Debit plus gift vouchers sold, on tenant-local calendar days (defaulting to Europe/Dublin, resolved via `Tenant locale` inside `lib/money/received.ts`). Redemptions of vouchers and prepaid sessions are not money received. The dashboard's customer Sales ledger (`lib/dashboard/metrics/salesLedger.ts` + `salesLedgerQueries.ts`) reads the same deduplicated sales boundary (payments, online offer orders without double-counting mirror payment rows, desk gift vouchers, and online voucher orders) so the Sales tab reconciles cleanly with `Money received` and `/payments`.

## Tenant locale
The one module that owns per-tenant region, currency, timezone, calendar-day bucketing, and SaaS billing VAT policy (`lib/locale/region.ts` + `lib/locale/regionStore.ts`): fail-safe region loaders (`getTenantRegion`, `getTenantRegionFor`, `getTenantRegionFromDb`), bound `TenantLocale` formatters (`formatCents`, `formatCentsExact`, `formatMajor`, `localDay`, `localYear`, `formatShortDay`, `formatLongDay`), and `getTenantBillingTaxPolicy` (which applies the Irish platform VAT rate to IE tenants and 0% B2B export VAT to non-IE tenants, decoupled from `defaultTaxRateBp` used for the tenant's own accounting exports). Historical `billing_invoices` freeze their own `currency` alongside `vat_rate_bp`. Billing engine, capture, credit top-ups, billing screens/emails, receipts/ledgers, exports, and `Money received` all read from this seam.

## Tenant integration standing
The one tenant-scoped registry module that reports whether each of the 10 external integrations (Gmail, IMAP, Mailgun sending domain / Custom Email, Google Business Profile + Search Console + Analytics, Facebook / Meta Lead Ads and social posting, Stripe, GoCardless, WhatsApp, Voice AI, and InBody) is `connected`, `needs_attention`, or `not_connected`, together with its safe identity, remediation note, timestamps, and sub-capabilities (`lib/integrations/standing.ts`). Every read takes an explicit `tenantId` (never ambient request DB state) and assembles views field-by-field so secrets (OAuth tokens, IMAP passwords, Whapi tokens, InBody API keys and webhook secrets) never cross the seam. Onboarding tiles and first-sign-in gating, Setup checklist detections, Dashboard requirements, Settings Connections, and Platform Console all read from this one module.

## Enquiry intake
The one module that takes "an enquiry arrived from channel X" (lead-ad form, website form, campaign sign-up, online checkout, WhatsApp/Messenger/Instagram message, inbound integration) and decides everything that follows: the marketing-campaign link, whether this is the same person as an existing lead, creating or reopening the lead card, joining a Messenger copy of a lead-ad form, the activity entry and the Meta Lead event.

## Same person
Two records are the same person when they share an email or phone AND their first names are compatible (`lib/people/samePersonModel.ts`). Household members with different first names are different people.

## Booking rules
The one module that answers both "what times can this treatment be offered on this day" and "is this time allowed", from one day plan: opening hours, block-outs, existing bookings and their turnaround, rooms and machines, staff on the rota, daily limits, the treatment's start pattern and the closing rule.

## Tool definition
One Adonis tool, defined in one module: its schema, what it does, and for a write tool its approval card and freeze step, plus its category and step label. The tool registry, dispatch and the approval gate are derived from the list of tool definitions.

## Meta Graph client
The one module that talks to Meta's Graph API: transport, timeouts, error mapping, paging and noting a revoked grant. An HTTP adapter in production and a fake Meta adapter in tests sit at its seam.

## Conversation
One person's chat with the business, across WhatsApp, Messenger, Instagram and email, whichever of their records (a lead, a client, or a lead linked to a client on the same number) holds each message. Each message appears once. Its state: the last real message (not a staff note, a system row or an unsent AI draft), whether a reply is owed (the last real message is theirs), whether it is unread, its current priority (only while a reply is owed), the waiting suggested reply (only while a reply is owed), whether a Meta DM reply window is still open, and where a reply goes. Both the Inbox and Adonis Action Queue staleness read from this one module (`lib/conversation/`).

## Chat messages
The one write path for a Conversation: "a message arrived from this channel identity" (who owns it, store it once, which lead card it moves, STOP consent, notify, triage) and "staff or Adonis replied to this person" (which number or DM, send, store, mark read, clear the suggestion, lead status, rescore). WhatsApp (Whapi) and Meta (Messenger, Instagram) are two transport adapters behind it (`lib/chat/`: `messageArrived`, `sendReply`, `deliveryUpdated`). An automation's reply (the triage auto-reply, a lead flow) only sends and stores.

## First contact
When a lead was first contacted: a message sent to the lead, a message sent to its linked client since the lead came in (unless both have a phone number and the numbers differ: a different chat, such as a household member), or a sent lead-flow message. A lead is waiting until first contact. One rule for the board, the tiles, the dashboard and Adonis (`lib/firstContact/`).

## Media library
The one module every reusable studio image, video clip, and document passes through (`lib/image/library.ts`, `lib/image/rawMediaHygiene.ts`, `lib/image/photoIndex.ts`, `lib/video/brollLibrary.ts`): one allow-list (images including `.gif`, videos, inert documents, and forced-download `.zip`; never `.html` or `.svg`), safe filename generation, image/video metadata probing with cached video display `rotation` (so Library Reel builds run zero redundant sequential `ffprobe` passes), tenant-scoped file resolution, folder management, skip-export opportunistic vision indexing, and one shared raw-media hygiene seam (`isGeneratedExportFilename`, `isEligibleRawMedia`, `filterEligibleRawMedia`) consumed across Library Reels, Carousels, Slide Redesign, and Meta Ad Creatives so exported reels/posts, finished-ad folders, baked-text graphics, and off-season holiday shots never leak into new creatives. Callers never write directly to the shared library directory or construct unchecked library file paths.

## Video project
The one module that owns a Content Studio reel from creation to final MP4 (`lib/video/projects.ts`, `lib/video/libraryReel.ts`, `lib/video/reelQa.ts`): atomic project creation and probed clip ingestion, status-transition guards, manual and conversational AI edits, `replaceMainAsset` (so callers never mutate `video_assets` directly or leak old MP4 files), the awaitable transcribe -> plan -> render pipeline (with STT, AI director, Library Reel, and Storyboard QA adapters behind its seam and Satori end cards for both reels and video ads), and single atomic `publishRenderedOutput` so `status` flips to `"rendered"` strictly once after Storyboard QA, transcript/timeline sync, and draft MP4 cleanup complete.

## Generative video jobs
The one module that queues and executes AI-generated video clips (image-to-video B-roll batches and clip-to-clip V2V transforms, `lib/ai/video/`): preflight validation, upfront AI-cap checks, provider and cost resolution, atomic generating-asset lifecycle, probing, metering, and ready-only asset exposure behind fal, Runway, and vision adapters.

## Member standing
The one module that resolves a gym member's active, ending, frozen, and upcoming memberships, their anchored usage period (defaulting to one month when absent and unlimited when a plan row is missing), credit bookings used in that period, recurring billing standing across Stripe Card and GoCardless Direct Debit, and every membership status transition (`lib/memberships/`, backed by Stripe and GoCardless adapters). Each business runs at most one active recurring membership rail at a time (Stripe or GoCardless, never both simultaneously; switching is blocked while live memberships remain on the current rail; Stripe may stay connected alongside GoCardless strictly for instant one-off Offers and Gift Vouchers). Mutual exclusion across rails, `past_due` duplicate-subscription protection, GoCardless cancellation matching Stripe (moving the membership to `cancelled`), signed setup tokens, status pages, event deduplication, and tenant-locale invite emails all live behind this seam.

## Corporate outreach
The one module that owns local business outreach campaigns, prospect lifecycle transitions (explicit restore required before drafting skipped prospects), automatic geocode invalidation when a campaign's location changes, discover-and-enrich runs, guarded draft edits, unified batch drafting, and reply-to-CRM promotion (`lib/outreach/`). UI actions, Adonis tools, and the autonomous runner all call through this seam.

## Campaign results
The one module that computes a campaign's complete performance snapshot in one read (`lib/campaigns/`): landing page views, attributed leads, sales, cash collected, MRR, full ad-spend breakdown via the Meta Graph client, derived conversion and ROAS ratios, email broadcast and follow-up stats, asset progress, and AI build cost estimate.

## Agent skills
The one module that syncs, renames, stores, and loads built-in and custom skills for Adonis (`lib/agents/skills.ts` + one sandbox skill manifest): idempotent once-per-tenant seeding that honours operator off-toggles, one prompt read returning always-on bodies and the on-demand menu, and a unified 300-character description ceiling across built-ins and the editor.

## Appointment lifecycle
The one module every appointment write and payment-standing read passes through (`lib/appointments/book.ts` + `lib/appointments/lifecycle.ts` + `lib/appointments/complete.ts` + `lib/appointments/depositBalance.ts`): paid, prepaid-package, voucher, deposit, and pay-at-clinic (`unpaid`) bookings with atomic `Same person` lead conversion, rescheduling, status transitions (reopening under `Booking rules`, completing with session logs and receipts, reverting completed sessions with package-credit refunds), deposit standing (excluding package sales and package redemptions), balance settlement with receipt emails, and credit-safe deletion. Diary actions, Chat Smart Actions, balance collection, and Adonis tools all call through this seam.

## Appointment notifications
The one module that sends 1-to-1 appointment confirmations, reschedule notices, and 24-hour/2-hour reminders (`lib/appointments/notifications.ts`): honours the canonical automation trigger gate, reads deposit standing from `Appointment lifecycle`, deduplicates sends via `automation_log`, and delivers WhatsApp with automatic Email fallback behind an injectable delivery adapter (live Whapi/SMTP in production, in-memory adapter in tests).

## Prepaid credits
The one ledger and top-up module shared across AI, Email, and Voice prepaid balances (`lib/billing/prepaidLedger.ts` + `lib/billing/creditTopup.ts`): atomic balance mutations with audit rows, positive-cent validation, auto-topup configuration and single-read threshold triggers without circular imports, admin suspension kill-switches, and hosted one-off Checkout and off-session auto-topups routed uniformly through the `PaymentProvider` seam (`stripeProvider` in production, `devProvider` or a mock adapter in tests).

## AI model registry & metering
The one pure model registry (`lib/ai/modelRegistry.ts`) holding every Anthropic and OpenRouter model ID, token pricing, adaptive-thinking and progress-update capabilities, and agent/campaign picker metadata, paired with one thunk-gated, provider-neutral text completion seam (`meteredText` in `lib/ai/metered.ts`) that enforces the tenant's AI cap before any prompt/DB work, routes OpenRouter and native Anthropic uniformly with thinking headroom, prompt caching, optional fallback, and real token usage reporting.

## Client identity
The one control-plane module that owns client-app accounts (`lib/clientapp/identity.ts`, with HTTP cookie/session helpers in `lib/clientAuth.ts`): credential lifecycle, single-helper session revocation, orphan-credential detection and auto-purge, custom-domain tenant and live-client verification before stamping login time, single-use password reset tokens (never reactivating disabled logins on self-service reset), and staff/bulk/auto-invite workflows behind an injectable mail adapter that rolls back freshly minted credentials on delivery failure. Tenant nutrition/workout plan assignments live in `lib/clientApp.ts`.

## Member import
The one bulk-import module shared by both the spreadsheet wizard and platform migration presets (`lib/people/importMembers.ts`, over shared CSV/name parsers in `lib/memberImport.ts`): `Same person` deduplication, the blank-first-name household guard (filling contact blanks only, never notes, custom fields, or plans), 500-row chunked transactions, custom field persistence, and idempotent membership linking delegated through `assignMembership` (`Member standing`) for both new and matched existing members.

## Member class booking
The one module shared by the member timetable, one-tap "Same as last week" suggestions, missed-class recovery, and Voice AI trial class bookings (`lib/clientapp/memberBooking.ts`, paired with `memberBookingStanding` in `lib/clientApp.ts` and a delivery adapter in `lib/classes/missedRecovery.ts`): range week materialization, visibility (`memberCanSeeClass`) and eligibility filtering, booking window and cutoff enforcement, live batched occupancy and booked flags, combined membership-plus-package credit standing, canonical member single/batch booking, and credit-exempt trial class booking (`listOpenClassesForDate`, `bookTrialClass`) with team notification.

## Client self-booking & credits
The one module shared across Clinic Home, Recovery Suite, Member Home biometric cues, Plan & Credits, Member Concierge, and `/api/app/appointments*` (`lib/clientapp/selfBooking.ts`, paired with the pure capability seam `resolveClientAppCapabilities` in `lib/clientapp/capabilities.ts` and tenant-timezone slot checks in `lib/scheduling/selfBookSlots.ts`): computes authoritative prepaid therapy-bundle and gym-pack standing via `packageBalance` (`bookedByPackage`, `sessionsLeft`, `usableOn`), excludes expired and held-out sessions from bookable counts, enforces `canSelfBookAppointments` (`hasAppointments` + `calendar` module) and `Tenant locale` timezone/currency uniformly, automatically falls back from an expired or fully-held pack to the earliest-expiring usable pack on `date` (returning a clear `409` refusal when none exists), and routes bookings through `Booking rules` and `Appointment lifecycle`.

## Voice booking
The one module that executes live Gemini Voice tool calls (`lib/voice/liveBooking.ts` + `lib/voice/liveBookingModel.ts`): enforces the tenant's active `schedulingMode` at both session setup and runtime, gates live writes behind autonomy policy, routes 1:1 bookings strictly through `Booking rules` and pay-at-clinic (`unpaid`) `Appointment lifecycle` (never recording phantom card revenue in `Money recording`, and listing active treatments when unmatched), routes gym/hybrid class availability and trial bookings strictly through `Member class booking`, guards calling-lead linking and stage advancement with `Same person` (never overwriting a household member's lead), and handles live transfer, GDPR Do Not Call opt-out, and graceful hangup.

## Coaching assignments
The one module that assigns, updates, and removes a client's workout programs, standalone circuits, and nutrition plans (`lib/coaching/assignments.ts`): idempotent assignment with once-only automation trigger firing, explicit start-week/day positioning (stamping `start_updated_at` whenever set or reset so prior logs never override a coach's reset), and one canonical next-day progression rule shared by Coach UI, Adonis coaching tools, GAA squad bulk-assign, and the Client App.

## GAA squads & fixtures
The one module that owns GAA club squads/panels, player positions and injury/fitness flags, bulk squad coaching assignments (delegating through `Coaching assignments`), matches and pitch training sessions with venues/Eircodes and GAA Goals-Points scorelines, player RSVPs and roll-call attendance, and 1-15 (plus 13/11/9-a-side) pitch team sheets with Draft/Published visibility and Satori PNG graphics (`lib/gaa/model.ts`, `lib/gaa/store.ts`, `lib/gaa/teamSheetImage.ts`). Coach UI, Player App, and Adonis GAA tools all call through this seam.

## Automation lifecycle
The one module that owns every automated follow-up and workflow run across a tenant (`lib/workflows/` + internal legacy drain): triggering on domain events, evaluating filters and stop rules, mutating and reading active/historical runs (including in-flight legacy `lead_flow_runs` drained privately behind the seam), enforcing automatic WhatsApp-to-Email fallback on undeliverable or failed WhatsApp sends via one injectable delivery adapter, and gating `Appointment notifications`. Callers never dual-fire workflows and legacy leadFlows, never check `isHandledByWorkflow`, and never query `lead_flow_runs` or `automation_queue` directly.

## Pipeline stage transitions
The one module that owns every lead board, stage definition, and lead stage transition (`lib/pipeline/`): moving a lead by stage ID or role, placing new or imported leads onto a board, moving leads during stage/pipeline deletion, and running the daily 90-day lapse and reactivation sweep. Every write enforces `stageColumns` dual-writes, append-only `lead_stage_events` (supporting backdated import timestamps), Meta conversion-lead notifications (`crmStage`), `Activity log` entries, and `Automation lifecycle` hooks (emitting `lead.stage_changed` on lapse transitions, keeping reactivation quiet, and counting repeat purchases via `purchaseCount`).

## Ad attribution
The one module that owns how visits, enquiries, bookings, and purchases are credited to ads and campaigns (`lib/attribution/` + `lib/ads/`): resolving and upgrading arrival records, enforcing 30-day arrival inheritance strictly under `Same person` (matching voucher orders on buyer identity rather than recipient), routing website bookings through `Enquiry intake`, and computing ad-level conversions and revenue from the same deduplicated sales rules as `Money received` (excluding cancelled vouchers and using `coalesce(paid_at, created_at)`).

## Activity log
The one module that records and projects tenant activity across the global `/activity` feed, Lead profile timelines, and Client journeys (`lib/activity/`): typed event recording with indexed `actor`, `lead_id`, and `client_id` columns alongside structured `meta`, canonical actor labeling (distinguishing Adonis AI `agent`, `automation`, `user`, and `system`), shared workflow trigger labels from the workflow model, and a narrow read fallback strictly for historical pre-refactor rows.

## Video calls
The one module that owns live and scheduled video calls from creation through recording and transcription (`lib/calls/`): room creation, scheduling/unscheduling, invitee management, email invites and 15-minute reminders formatted via `Tenant locale`, automatic Diary (`calendar_events`) creation/update/removal on every schedule, invite, or delete mutation, and post-call recording ingestion and summary generation behind injectable delivery, storage, transcription, and AI adapters.

## Workspace navigation
The one module that defines every destination across the desktop rail, workspace sub-panels, mobile drawer, and Cmd+K palette (`lib/ui/navigation.ts`): one route registry, one active-route matcher, one icon map, and one visibility gate (`pathAllowed`, `isAdmin`, `schedulingMode`, `showSetup`) shared across all shell surfaces.

## Inbox classification
The one module that classifies email threads into four first-class buckets (`people`, `receipts`, `notifications`, `promotions`), applies human-reply rescue (`hasOut`), computes unread and needs-reply standing consistently across the Inbox list, nav badge, and dashboard metrics, and formats Inbox timestamps via `Tenant locale` (`lib/inbox/`).

## Background runner
The one in-process scheduling module that runs recurring background jobs and boot-time startup hooks (`lib/jobs/runner.ts` + `lib/jobs/boot.ts`): `globalThis`-guarded boot coordination (`ensureBackgroundJobsStarted`) across the dispatch ticker, daily automations, nightly backup, and daily lapse sweep, `.unref()`-safe timers, per-job overlap locks, atomic daily claim-with-retry (`claimDailyRun` / `resetDailyClaim`), graceful teardown (`stopBackgroundJobs`), `job_runs` observability (always recording daily/slow jobs and recording non-empty or failing minute ticks), and explicit one-time site seeding (`ensureSitesSeeded`) separated from recurring timers.
