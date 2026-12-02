# Stage 2D — Scale, Global Expansion & Open Ecosystem

Date: 2026-12-02
Status: Approved (Track 2, Phase 4 — Final Stage)

## Goal

Remove architectural scaling ceilings (serial ticker, Dublin/EUR/binary clinic-or-gym assumptions, closed data silos) and position AdonisAgent as a global, multi-vertical, extensible operating system with durable background jobs, zero-touch site generation, a tenant-scoped MCP server, signed webhooks, accounting export, and a privacy-preserving cross-fleet benchmark graph.

## 1. Durable Leased Job Queue & Bounded-Concurrency Ticker

- **Pure scheduling & backoff model (`app/src/lib/jobs/queueModel.ts`):**
  - Exponential retry backoff with jitter-free deterministic schedule (`computeBackoffMs`), dead-letter transitions, and bounded concurrency runner (`runWithConcurrency`).
- **Control-plane SQLite durable queue (`app/src/lib/jobs/queue.ts` + `queue.test.ts`):**
  - Auto-bootstraps `background_jobs` table on `controlSqlite` (`id`, `tenant_id`, `kind`, `payload_json`, `status`, `attempts`, `max_attempts`, `run_after`, `lease_owner`, `lease_until`, `dedupe_key`, `last_error`, `created_at`, `updated_at`).
  - Atomic lease acquisition (`claimDueJobs`), completion (`completeJob`), retry/dead-letter failure handling (`failJob`), stale lease recovery across process restarts, and idempotent deduplication (`enqueueJob`).
- **Concurrent tenant ticker (`app/src/lib/dispatch/ticker.ts`):**
  - Upgrades `runDispatchOnce` from a serial `for (const t of active)` loop to `runWithConcurrency(active, 4, ...)` plus processing pending durable `background_jobs` (including signed outbound webhook deliveries!).

## 2. Global Region/Locale Engine & Data-Driven Vertical Packs

- **Global Region Engine (`app/src/lib/locale/region.ts` + `region.test.ts`):**
  - Regional presets (`IE`, `UK`, `US_EAST`, `US_WEST`, `EU`, `AU`, `AE`) encapsulating `timeZone`, `currency`, `locale`, `vatRateBp`, `taxLabel`, `callingWindowStartHm`, `callingWindowEndHm`.
  - Pure `formatRegionalMoney`, `regionalDateIso`, `isWithinCallingWindow`, and `normalizeRegionConfig` (defaulting to Ireland `Europe/Dublin` / `EUR` for 100% backward compatibility).
- **Data-Driven Vertical Packs (`app/src/lib/verticals/packs.ts` + `packs.test.ts`):**
  - 8 curated vertical packs (`recovery_longevity`, `strength_gym`, `pilates_reformer`, `physio_chiro`, `medspa_aesthetics`, `crossfit_combat`, `dental_wellness`, `general_clinic`), each projecting onto base `VenueType` + custom `Vocab` overrides, recommended `CLIENT_APP_PRESETS` id, default scheduling mode, starter service catalog, and clinical guardrail strictness.

## 3. Zero-Touch AI Site Factory (Composed with `customHostnames.ts`)

- **Pure blueprint generator (`app/src/lib/cms/siteFactory.ts` + `siteFactory.test.ts`):**
  - Takes `{ businessName, verticalId, city, services, accentHex, bookingUrl, customDomain }` and emits a complete, responsive, Obsidian/Daylight-aligned HTML landing page with `LocalBusiness` JSON-LD structured data, OpenGraph meta, accessible navigation, services grid, booking CTA, and Cloudflare DNS setup instructions using existing `cnameTarget()`.

## 4. Open Ecosystem: Tenant-Scoped MCP Server, Outbound Webhooks & Accounting Export

- **Tenant-Scoped MCP Server (`app/src/lib/ecosystem/mcpProtocol.ts` + `mcpProtocol.test.ts` + `app/src/app/api/mcp/route.ts`):**
  - Implements JSON-RPC 2.0 MCP (`initialize`, `tools/list`, `tools/call`) exposing safe, read-only tenant intelligence tools (`get_business_summary`, `check_free_slots`, `list_active_offers`, `get_retention_overview`).
  - Authenticated strictly via hashed per-tenant API token (fail-closed, never touches default tenant); added to `PUBLIC_API_PREFIXES` in `middleware.ts`.
- **HMAC-Signed Outbound Webhook Bus (`app/src/lib/ecosystem/webhooks.ts` + `webhooks.test.ts`):**
  - Canonical event envelope (`booking.created`, `lead.created`, `order.paid`, `membership.activated`, `scan.received`), `X-Adonis-Signature: t=<unix>,v1=<hmac_sha256>` signer & constant-time verifier, and SSRF URL validator rejecting private/loopback/link-local hosts.
- **Xero & QuickBooks Accounting Ledger Exporter (`app/src/lib/ecosystem/accountingExport.ts` + `accountingExport.test.ts`):**
  - Generates RFC-4180 CSVs formatted directly for **Xero Sales Invoices** and **QuickBooks Online** with exact net/VAT/gross breakdown, receipt numbers, and currency/tax codes.

## 5. Privacy-Preserving Cross-Fleet Outcome Graph

- **Pure k-anonymity benchmark engine (`app/src/lib/fleet/outcomeGraph.ts` + `outcomeGraph.test.ts`):**
  - Enforces strict `k >= 5` minimum cohort size per vertical before emitting any benchmark percentile (`p25`, `p50`, `p75`), strips all tenant identifiers, winsorizes extreme outliers, and ranks anonymized skill playbooks by verified conversion uplift (`rankPlaybooksByOutcome`).

## Verification

1. `npm test -- src/lib/jobs/queue.test.ts`
2. `npm test -- src/lib/locale/region.test.ts` and `src/lib/verticals/packs.test.ts`
3. `npm test -- src/lib/cms/siteFactory.test.ts`
4. `npm test -- src/lib/ecosystem/mcpProtocol.test.ts`, `webhooks.test.ts`, `accountingExport.test.ts`
5. `npm test -- src/lib/fleet/outcomeGraph.test.ts`
6. `npm run typecheck` and clean `rm -rf .next && npx next build`.
