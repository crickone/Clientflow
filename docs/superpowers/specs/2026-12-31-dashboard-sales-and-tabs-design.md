# Dashboard Tab Alignment & True Sales Ledger Design

**Date:** 2026-12-31
**Scope:** Align every dashboard tab's heading with accurate, high-level data; replace the mislabelled lead-pipeline "Sales" tab with a true customer Sales & Transactions tab backed by a single deduplicated sales ledger seam; fix gym Finance gaps, multi-channel Communication unread counts, Competitor top-row KPIs, Marketing misplaced widgets, and remaining hardcoded EUR/Dublin formatting across dashboard widgets.

## 1. Problem & Audit Summary

Auditing all 13 dashboard presets (`src/lib/dashboard/presets.ts`) and widget loaders (`src/lib/dashboard/widgets/*.tsx`) surfaced six concrete heading-to-data defects:

1. **Sales tab (`presetKey: "sales"`):** Contains 15 lead-pipeline widgets (`sales.newLeads`, `sales.funnel`, `sales.staleLeads`, etc.) and zero actual sales, customers, items purchased, payment types, or payment methods.
2. **Finance tab (`presetKey: "finance"`):** Gyms only see MRR, active members, churn, renewals, and vouchers, with no `Money received` or `Revenue trend`. Clinic Finance also overlaps with transactional sales breakdowns and hardcodes `formatEur` (`EUR`) and `Europe/Dublin`.
3. **Marketing tab (`presetKey: "marketing"`):** Includes `marketing.ratingGap` (a Competitors metric already rendered on the Competitors tab) and lacks a dedicated top-level Ad Spend tile.
4. **Content & Social vs Social tabs:** Two separate tabs carry "Social" in their names (`Content & Social` is Content Studio production/publishing; `Social` is Facebook/Instagram audience analytics).
5. **Communication tab (`presetKey: "communication"`):** `communication.unread` only counts unread emails (`unreadEmails()`), ignoring unread WhatsApp, Messenger, and Instagram chats and contradicting `overview.unreadMessages`.
6. **Competitors tab (`presetKey: "competitors"`):** Places internal `Research spend` in the top-4 hero KPI row instead of total active competitor ads.

## 2. Tab Structure & Presets

- **Sales (`presetKey: "sales"`, domain `orders`, label `Sales`, icon `Receipt`):**
  10 widgets across 5 full 4-column rows (20 spans, both Clinics and Gyms), all marked `sensitivity: "financial"`:
  1. `orders.totalSales` (S): Net sales in period vs previous period, with refunded count note when present.
  2. `orders.transactionCount` (S): Paid transaction count vs previous period, split by recurring vs one-off.
  3. `orders.buyers` (S): Distinct paying customers in period, split by new vs repeat buyers.
  4. `orders.avgSale` (S): Average net sale amount vs previous period.
  5. `orders.trend` (XL): Daily/weekly net sales vs previous period in tenant currency.
  6. `orders.byCategory` (M): Revenue and count by what customers bought (`Memberships`, `Packages`, `Treatments`, `Online offers`, `Gift vouchers`, `Other`).
  7. `orders.byMethod` (M): Revenue and count by how customers paid (`Stripe Card`, `GoCardless DD`, `Card`, `Cash`, `Bank transfer`, `Desk`), reading actual `gift_vouchers.payment_method` and Stripe/GoCardless rail metadata.
  8. `orders.byPaymentType` (M): Revenue and count by payment type (`Recurring`, `One-off`, `Deposit`, `Balance`), with a muted footnote when prepaid/voucher redemptions occurred (never added into cash sales).
  9. `orders.topCustomers` (M): Top buyers in period with purchase count, total spent, and `/clients/[id]` link.
  10. `orders.recentSales` (XL): Customer sales ledger table showing Date, Customer (linked), What they bought (+ category tag), Payment Type, Paid Via, and Net Amount (+ Refunded/Partial refund tag), clicking through to `/payments`.
- **Leads & Pipeline (`presetKey: "leads"`, domain `sales`, label `Leads & Pipeline`, icon `TrendingUp`):**
  Retains all 15 existing `sales.*` widget keys unchanged (preserving saved layouts and visibility overrides) under a clear heading that matches the data.
- **Finance (`presetKey: "finance"`):**
  Focused on accounting, cashflow, and recurring health.
  - Clinic (9 widgets, 16 spans): `finance.revenue`, `overview.cashToday`, `overview.deferredRevenue`, `finance.avgSpend`, `finance.revenueTrend`, `finance.byService`, `finance.packages`, `finance.vouchers`, `finance.byMethod`.
  - Gym (8 widgets, 16 spans): `finance.revenue`, `overview.mrr`, `overview.activeMembers`, `finance.churn`, `finance.revenueTrend`, `finance.membersGainedLost`, `finance.renewals`, `finance.vouchers`.
- **Marketing (`presetKey: "marketing"`):**
  Replaces `marketing.ratingGap` with `marketing.adSpend` (total tracked campaign ad spend and attributed revenue), keeping 11 widgets and 20 spans.
- **Content Studio (`presetKey: "content"`)** and **Social Media (`presetKey: "social"`)**:
  Renamed cleanly so publishing production and audience analytics are unambiguous.
- **Communication (`presetKey: "communication"`):**
  `communication.unread` switches to multi-channel `unreadMessages(ctx.tenantId)` (emails + chats).
- **Competitors (`presetKey: "competitors"`):**
  Adds `competitors.activeAdsCount` (S) in the top-4 KPI row and places `competitors.researchSpend` (S) beside `competitors.activeAds` (L) at the bottom (10 widgets, 20 spans).

## 3. Data Seam & Deduplication (`salesLedger`)

- **Pure module:** `app/src/lib/dashboard/metrics/salesLedger.ts` owns types (`SaleRecord`, `SaleCategory`, `SalePaymentType`, `SalePaymentRail`), payment classification (`classifyPaymentSale`), summary metrics (`summarizeSales`), breakdowns (`salesByCategory`, `salesByPaymentRail`, `salesByPaymentType`, `topSalesCustomers`), and time bucketing (`salesByBucket`).
- **Server loader:** `app/src/lib/dashboard/metrics/salesLedgerQueries.ts` (`loadSalesLedger(fromIso, toIso, db?)`) uses `rangeBoundsMs`, `getTenantRegionFromDb(h).timeZone`, and `inLocalDays` to align local calendar days with `Money received` (`lib/money/received.ts`).
- **Single-count guarantee:** Online `offer_orders` deduplicate against their mirror `payments` row via `offer_orders.payment_id` and Stripe ref matching; desk `gift_vouchers` (`source = 'staff'`, not cancelled) and paid/refunded `voucher_orders` are included once; `voucher` and `package` payment rows are counted separately as redemptions and never mixed into net sales.

## 4. Saved Tab Upgrades & Locale Consistency

- `tabs.ts` upgrades untouched legacy saved tabs for `sales`, `finance`, `marketing`, and `competitors` without touching customised user tabs.
- Dashboard money and date renderers (`overview.tsx`, `finance.tsx`, `orders.tsx`, `marketing.tsx`, `email.tsx`, `competitors.tsx`, `ai.tsx`, `dashboard/money/[view]/page.tsx`) format currency and local dates via `Tenant locale` (`getTenantLocale()` / `getTenantRegion()`).

## 5. Verification

- Pure unit tests (`salesLedger.test.ts`), DB-backed seam tests (`salesLedgerQueries.test.ts`), updated `catalog.test.ts`, `presets.test.ts`, `tabs.test.ts`, and `communication` unread tests.
- Full `npx tsc --noEmit` and `npm run build` before committing, pushing, and deploying to Railway.
