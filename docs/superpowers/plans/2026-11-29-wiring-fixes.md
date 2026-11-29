# Wiring Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every figure, status and control found mis-wired in the 2026-11-29 audit reads the real data the system already holds, and Adonis's writes run the same steps as the screens.

**Architecture:** No new subsystems. Each fix points a reader at an existing source of truth, or routes a write through the existing library function the UI already uses. Where the same figure is computed in several places, one shared function is introduced and every reader calls it. Pure rules go in a `*Model.ts` file with a unit test; the IO wrapper stays thin.

**Tech stack:** Next.js 15 App Router, TypeScript, Drizzle over better-sqlite3 (one DB per tenant plus control.db), node:test via `npm test`.

**Scope note:** This is a task-level plan. Each task names the files, the change, the test and the done-when. Code is written at execution, test first. Eight batches, each shippable on its own. Paths are relative to `app/src/` unless they start with `app/` or `admin/`.

## Global Constraints

- No emojis anywhere (UI, code, comments, commits, docs).
- UI changes are on hold except what a task below names. Do not restyle anything.
- UI copy: short factual sentences. No "X rather than Y", no "not just X".
- Tables use `.dt-wrap` + `table.dt`. Dropdowns and buttons keep the standard padding.
- Never `git add -A`. Chain `git add <files> && git commit`. Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- No production data writes without the owner's explicit yes. Schema changes go through the boot migration only (`lib/db/tenant.ts`), additive columns with defaults.
- Never read or diagnose tenant state from local `app/data` files. Do not work around a denied production read.
- No personal data, phone numbers or real names in code, fixtures, tests or commits.
- Agent writes stay behind the approval gate. A new write tool needs a `WRITE_TOOL_META` entry, a `toolCategories.ts` entry, the orchestrator tool list, and the golden registry (`toolsRegistry.golden.json`, count updated in `toolsRegistry.test.ts`).
- Lead counts always exclude `leads.inbox_only`.
- "Money received" means payments by cash, card or bank transfer (`isRevenueMethod`, `lib/dashboard/metrics/finance.ts`). Voucher and package payments are redemptions.
- Each batch ends with: `npm run typecheck`, `npm test`, `npx next build`, commit, push `main`, `cd app && railway up --detach`, wait for SUCCESS, check `/api/health`. Warn the owner before each deploy.
- Progress ledger: append `Task N: complete (commits a..b)` to `.superpowers/sdd/progress.md` under a heading `Wiring fixes 2026-11-29`.

## Decisions taken (owner can overrule before the batch starts)

| # | Decision | Batch |
|---|----------|-------|
| D1 | A full refund deletes the order's payment row and logs it. A partial refund lowers the payment by the refunded amount and records `offer_orders.refunded_cents`. | A |
| D2 | Voucher sales are added to money-received figures by reading `gift_vouchers` / `voucher_orders` at sale date. No payment row is invented for a sale. | A |
| D3 | Campaign Sales = paid orders for the campaign's offers, plus won leads with no order (offline). Cash collected = those orders' amounts, plus money-received payments by the offline converts inside the campaign window. Memberships no longer count at list price. | B |
| D4 | Campaign leads and converts are keyed by the campaign's pipeline id, not its name. | B |
| D5 | ROAS everywhere = cash collected / ad spend. MRR is shown beside it, never added in. | B |
| D6 | A chat "needs reply" when its last message is inbound. "Unread" is a per-conversation read marker set when staff open it. AI sorting no longer decides either. | C |
| D7 | An ad campaign can be linked to a marketing campaign (`ad_campaigns.campaign_id`). Lead-form ads count their leads and spend through that link. | F |
| D8 | Gym package credits are counted from class bookings inside the package window. The +/- buttons become an adjustment on top. | G |
| D9 | Plan switches that do nothing (Open access, Priority booking, Allow auto-renewal, Restrict to membership holders, plan visibility, staff "Approved") are hidden until built. Class "Visibility" is enforced. | G |

---

## Batch A: Money figures

### Task 1: Refunds leave revenue

**Files:** `lib/offers/fulfil.ts` (`refundOrder`), `app/api/stripe/webhook/route.ts` (`charge.refunded`), `lib/db/schema.ts` + `lib/db/tenant.ts` (`offer_orders.refunded_cents` integer default 0, `offer_orders.payment_id` integer null), `lib/offers/store.ts`, new `lib/offers/refundModel.ts` + test, `lib/offers/refund.test.ts`.

- [ ] Test (pure): `refundPlan(orderAmountCents, alreadyRefundedCents, stripeAmountRefundedCents)` returns `{ kind: "full" | "partial" | "none", paymentAmountCents, refundedCents }`. Cases: full, partial, second partial reaching full, repeat webhook (no change), refund above amount (clamped).
- [ ] `fulfilCheckout` stores the id of the payment row it writes in `offer_orders.payment_id`. For orders without one (older), the refund finds the row by client + `Online:` note + amount.
- [ ] `refundOrder` takes the refunded amount. Full: order `refunded`, packages off (as now), payment row deleted, lead re-evaluated through the existing pipeline hook so a buyer with no other payment leaves won. Partial: order stays `paid`, `refunded_cents` set, payment amount lowered, packages left on.
- [ ] Webhook passes `amount_refunded` and acts on partial refunds too.
- [ ] Integration test on a scratch tenant DB: pay, refund, assert `paymentsIn` total, `cashReport().total` and the order status.
- [ ] `offerTotals` and the Sell online list subtract `refunded_cents`.
- [ ] Done when a refunded sale is in no revenue figure. Existing refunded orders in production still have their payment row: list the count for the owner and ask before any cleanup.

### Task 2: One "money received" function

**Files:** new `lib/money/received.ts` + `lib/money/receivedModel.ts` + test; readers: `lib/dashboard/metrics/finance.ts`, `financeQueries.ts`, `lib/queries.ts` (`cashReport`, `topClientsBySpend`, `getClientStats.totalSpend`), `lib/dashboard.ts` (`revenueThisMonthEur`), `lib/assistant/tools.ts` (`businessOverview`, `financialSummary`), `app/reports/page.tsx` (label only).

- [ ] Test (pure): given payment rows and voucher sales, `moneyReceived` sums revenue-method payments plus voucher sales, excludes `voucher` and `package` methods, excludes cancelled vouchers, buckets by Europe/Dublin day.
- [ ] `received.ts` reads `payments`, `gift_vouchers` (desk sales, `source='staff'`, not cancelled) and `voucher_orders` (`status='paid'`) for a range.
- [ ] Point every reader above at it. Reports "Online sales" adds paid voucher orders and its detail line says "campaign pages and gift vouchers".
- [ ] `topClientsBySpend` and `revenueThisMonthEur` use Dublin days.
- [ ] Done when the dashboard, Reports and Adonis give the same total for the same range (assert in one integration test).

### Task 3: Gift voucher tile

**Files:** `lib/dashboard/metrics/financeQueries.ts` (`voucherStats`) + its test.

- [ ] "Redeemed" sums `voucher_redemptions.amountEur` by `createdAt`.
- [ ] "Sold" excludes vouchers with `cancelledAt`.
- [ ] Test: a EUR 100 voucher with EUR 20 used shows EUR 20 redeemed; a cancelled voucher is not sold.

---

## Batch B: Campaign page figures

### Task 4: Sales and cash collected from real orders (D3, D4, D5)

**Files:** `lib/campaigns/scoreboardData.ts` (`gatherCampaignRevenue`, `aggregateConvertRevenue`), `scoreboard.ts`, `panelMetrics.ts`, `lib/offers/store.ts` (`listCampaignOrders`, `offerTotals`), `lib/leads.ts` (`countLeadsByCampaign`), `lib/pipeline` (`pipelineForCampaign`), `lib/dashboard/metrics/marketing.ts`, `lib/dashboard/widgets/marketing.tsx`, `app/marketing/campaigns/page.tsx`, `app/marketing/campaigns/[id]/page.tsx`, tests beside each.

- [ ] Test (pure): `campaignMoney({ orders, offlineConverts, offlinePayments })` returns sales, cash and converts per D3. Cases: one buyer two orders (2 sales), refunded order (0), partial refund, won lead with no order and a card payment in window, payment outside window, voucher-method payment (ignored).
- [ ] `gatherCampaignRevenue(campaign)` takes the campaign row: leads and won leads by `pipelineForCampaign(campaign.id)`; orders by `offers.campaign_id`. Falls back to the name match only for campaigns with no pipeline.
- [ ] Leads exclude `inbox_only`, and exclude `source` `checkout` (abandoned checkout). A buyer (`source` `offer`) counts as a lead once.
- [ ] MRR stays as its own number. ROAS = cash / spend in `scoreboard.ts`, `marketing.ts` and `marketing.tsx`.
- [ ] The list page "Sales" tile and the campaign page "Sales" KPI both read the same field.
- [ ] Update `scoreboard.test.ts`, `panelMetrics.test.ts`, `marketing.test.ts`, `marketingQueries.test.ts`.
- [ ] Done when list page, campaign page and dashboard show identical sales, cash and ROAS for one campaign.

### Task 5: Page views from the bot-filtered counter

**Files:** `app/marketing/campaigns/page.tsx`, `[id]/page.tsx`, `lib/dashboard/metrics/marketingQueries.ts` (`landingViewsIn`), `lib/analytics/pageViews.ts`.

- [ ] Add `landingViewsAllTime(slug)` beside `landingViewsIn`. Both campaign pages use it. If the campaign predates the tracker (tracker count is 0 and `landing_views` > 0), show the old counter.
- [ ] Keep `incrementCampaignViews` writing for now; nothing reads it except the fallback.
- [ ] Test the fallback rule as a pure function.

### Task 6: Email stats

**Files:** new `lib/marketing/sendStats.ts` + model + test; `app/campaigns/[id]/page.tsx`, `lib/campaigns/emailMetrics.ts`, `lib/marketing/events.ts` (read only).

- [ ] Test (pure): from `email_events` rows, cumulative counts by distinct send: sent (all sends minus failed), delivered, opened, clicked, bounced, complained, unsubscribed. A send that was opened then clicked counts in delivered, opened and clicked.
- [ ] Bulk-email "Delivery stats" and the campaign Email panel both use it. Open rate = opened / delivered, click rate = clicked / delivered.
- [ ] The campaign Email panel also counts the sign-up nurture emails for that campaign, shown as a second line "Follow-up emails: N sent" (trace the nurture send log first; if it has no per-email record, say so in the task report and stop at broadcast emails).

### Task 7: Same-named campaigns

**Files:** `lib/agents/tools.campaign.ts` (slug creation), `lib/campaigns/store.ts`.

- [ ] A new campaign whose slug exists gets a numbered slug (`-2`). Test the pure slug picker.
- [ ] No change to existing rows.

---

## Batch C: Inbox and leads status

### Task 8: Needs reply and unread (D6)

**Files:** `lib/conversations.ts`, `lib/inbox/unified.ts`, `lib/adonis/todayModel.ts`, `lib/db/schema.ts` + `tenant.ts` (new table `conversation_reads`: owner_type, owner_id, channel, read_at, primary key on the first three), `app/communication/actions.ts` (mark read on open), `lib/dashboard/widgets/overview.tsx` + `communicationQueries.ts` ("Unread messages").

- [ ] Test (pure): `chatFlags(lastMessage, readAt)` gives `needsReply` = last message inbound; `unread` = last inbound newer than `readAt`. AI status plays no part.
- [ ] Opening a conversation writes `read_at`. Replying also sets it.
- [ ] Dashboard "Unread messages" = unread email + unread chats.
- [ ] Sidebar Inbox badge uses the same count.
- [ ] Done when a chat received while the AI allowance is used up shows as unread and in Needs reply.

### Task 9: Retire `leads.status` as a source

**Files:** `lib/queries.ts` (`leadConversionByTherapy`), `app/reports/page.tsx`, `lib/dashboard.ts` (`getNeedsAttention`), `lib/dashboard/metrics/salesQueries.ts` (reuse `conversionIn`, `isWon`, `slaBreachCount`), `app/leads/actions.ts` (delete uncalled `updateLeadStatusAction`).

- [ ] Reports "Lead conversion" uses stage roles: booked = role in booked, attended, won, repeat; lost = role lost.
- [ ] "New leads to follow up" = `slaBreachCount`-style: entry stage, no outbound message.
- [ ] Test on a scratch DB: a lead moved to won counts as converted and not as new.

### Task 10: Daily brief by venue

**Files:** `app/api/assistant/brief/route.ts`, `lib/dashboard.ts`.

- [ ] Clinic (appointments mode): today's bookings and earnings (`dashboardKpis`), chats awaiting reply, leads waiting, Google reviews with no reply, month money received (Task 2). Gym: as now.
- [ ] Test the data-picking function (pure) for both modes. No paid model call in tests.

### Task 11: Leads badge matches the board

**Files:** `lib/leads.ts` (`countLeadsInEntryStage`), `components/pipeline/LeadCard.tsx` (extract the "waiting" rule into `lib/pipeline/waitingModel.ts`).

- [ ] The badge counts only leads the board shows as waiting. One shared pure rule, one test.

---

## Batch D: Adonis writes run the real steps

### Task 12: `create_appointment` books a real appointment

**Files:** `lib/assistant/tools.ts` (schema + `createAppointment`), `app/appointments/actions.ts` and `app/api/appointments/route.ts` (extract the shared booking into `lib/appointments/book.ts` if it is not already a library function), `WRITE_TOOL_META`, orchestrator instructions, tests.

- [ ] Tool input gains `treatments` (names or ids, required), optional `usePackage` (default true, per the existing "bookings default to a prepaid session" rule), optional `priceEur`.
- [ ] The handler calls the same booking function as the screen: treatment durations set the end time, `checkBookingSlot` runs with the real treatments, package draw-down or payment as the screen does, `onAppointmentBooked`.
- [ ] Approval card reads "Book <client> for <treatments> on <date> at <time>, using 1 prepaid session".
- [ ] Test on a scratch DB: appointment has treatments, the package count drops, the lead moves to booked, a clash with a machine is refused.

### Task 13: Other writes go through the library functions

**Files:** `lib/assistant/tools.ts`: `createClient`, `logPayment`, `createLead`, `assignMembership`, `assignPackage`, `assignNutritionPlan`, `assignWorkoutProgram`; `lib/leads.ts` (`upsertLead`), `lib/memberships.ts`, `lib/sessionPackages.ts`, `lib/packages.ts`, `lib/automations` (`fireTrigger`).

- [ ] `create_client`: `fireTrigger("new_client_created")` + `logActivity`.
- [ ] `log_payment`: `onPaymentRecorded(clientId)`.
- [ ] `create_lead`: `upsertLead({ ..., actor: "agent" })`.
- [ ] `assign_membership`: `lib/memberships.ts` assign (billing date, duplicate check).
- [ ] `assign_package`: clinic tenants write clinic `packages` via `lib/packages.ts`; gym tenants `lib/sessionPackages.ts` assign (end date, activation). Choose by scheduling mode.
- [ ] Plan assignments fire `nutrition_plan_added` / `workout_plan_added`.
- [ ] Also fire `new_client_created` from the other client-creating paths: `offers/fulfil.ts`, `scheduling/bookConsultation.ts`, `api/appointments/route.ts`, `quickAddClientAction`. Not CSV import.
- [ ] One test per tool asserting the side effect (trigger queued, lead stage, dates present).

### Task 14: Adonis reads what the screens show

**Files:** `lib/agents/tools.campaign.ts` (new read tool `get_campaign_results`), `lib/agents/tools.sales.ts` (`get_lead_health` stage), `lib/assistant/tools.ts` (`search_messages`, `list_recent_messages`), `lib/adonisMap/peopleData.ts`, `lib/adonisMap/load.ts`, `toolCategories.ts`, orchestrator, golden registry.

- [ ] `get_campaign_results(campaignId)`: leads, sales, cash, ad spend (Meta + other), CAC, ROAS, page views, email stats, from the same functions as the campaign page.
- [ ] `get_lead_health` returns the live column name via `stageId`.
- [ ] `search_messages` also searches `lead_messages`; both message tools return the row's real channel.
- [ ] Business map: leads exclude `inbox_only` from lead counts (kept as contacts); Order includes paid `voucher_orders`.
- [ ] Tests: registry golden updated; one test per tool.

---

## Batch E: Ads screens

### Task 15: Ads list and ad set figures

**Files:** `app/marketing/ads/page.tsx`, `components/ads/AdCampaignList.tsx`, `components/ads/AdCampaignDetail.tsx`.

- [ ] The "Built in AdonisAgent" list takes spend and results from the live overview rows on the same page (matched by Meta campaign id), falling back to the cached figures with "as of <time>".
- [ ] Ad set figures match on `adSetId`, not name.

### Task 16: Sales keep their ad credit on a return visit

**Files:** `lib/arrival.ts`, `lib/offers/checkout.ts`, `lib/offers/fulfil.ts` (abandoned-checkout lead).

- [ ] The abandoned-checkout lead keeps the arrival from the first visit; a later paid order by the same email with no arrival inherits it. Pure rule + test.
- [ ] Account "Return on ad spend" label gains "from sales we could trace to an ad".

### Task 17: Stuck statuses

**Files:** `lib/social/schedule.ts`, `lib/dispatch/ticker.ts`, `lib/facebook/capi.ts` (`capiStatus`).

- [ ] A post left in `posting` for over 15 minutes is set to `failed` with reason "Interrupted, try again". Pure rule + test.
- [ ] `capiStatus` reports failed events as a third count.

---

## Batch F: Lead-form ads on the campaign page (D7)

### Task 18: Link ad campaigns to marketing campaigns

**Files:** `lib/db/schema.ts` + `tenant.ts` (`ad_campaigns.campaign_id` integer null), `lib/ads/service.ts`, `lib/agents/tools.ads.ts` (optional `campaignId` on create; set automatically when every ad links to one `/c/<slug>`), `components/ads/AdCampaignBuilder.tsx` (one dropdown "Part of campaign", optional), `lib/facebook/pages.ts` (lead-form intake), `lib/campaigns/metaSpend.ts` + model.

- [ ] Lead-form intake: when the lead's Meta `campaign_id` matches a linked ad campaign, the lead gets that marketing campaign's name and pipeline, and an arrival with `campaign` = the Meta campaign id.
- [ ] `metaSpend`: ads with no landing link count toward the linked marketing campaign. Extend `spendBySlug` to accept a map of Meta campaign id to slug; test that link-matched ads are not counted twice.
- [ ] Done when a lead-form campaign shows its leads and spend on the campaign page.

---

## Batch G: Gym side

### Task 19: Package credits from bookings (D8)

**Files:** `lib/sessionPackages.ts` (+ model, test), `lib/timetable.ts` (read only), `components/packages/PackagesView.tsx` (remove the small-print caveat line only).

- [ ] Used = attended or booked `session_bookings` in the package window + manual adjustment (`sessionsUsed` becomes the adjustment). Oldest active package is used first when a client holds two.
- [ ] "Activate on first booking" activates on the first booking. Status reads `expired` once `endDate` has passed (computed on read).

### Task 20: Membership next billing

**Files:** `lib/memberships.ts` (+ test), `lib/clientApp.ts`, `lib/dashboard/metrics/financeQueries.ts`.

- [ ] `currentBillingDate(startDate, interval, count, today)` rolls forward to the first date on or after today. All readers use it; the stored column is no longer trusted. Credits-used window follows it.

### Task 21: Class visibility enforced

**Files:** `lib/clientApp.ts` (`clientWeek`), the member booking path in `lib/timetable.ts`.

- [ ] Private classes are not listed for members and cannot be booked by them. Test both.

### Task 22: Lapse sweep and client profile read gym data

**Files:** `lib/pipeline/lapse.ts` (`isActive`), `lib/queries.ts` (`getClientStats`, clients list last visit and active filter), `app/clients/[id]/page.tsx`, `app/clients/page.tsx`, `lib/clientJourney.ts`, `lib/attendance.ts` (`clientActivity`), `lib/sessionPackages.ts` (`listPurchasedPackages`).

- [ ] Active = appointment, payment, attended or booked class, or an active membership.
- [ ] Profile: visits and sessions include attended classes; Plans tab lists gym packages and memberships too.
- [ ] Clients list "Last visit" = last completed appointment or attended class, same rule as the profile.
- [ ] Journey adds class attendance (first and latest), membership start and end, gym packages, voucher purchases.

### Task 23: Staff payroll from the rota

**Files:** `lib/staff.ts` (+ test), `lib/scheduling/rotaRepo.ts`.

- [ ] Hours = rota shifts in range when the person has any; otherwise timetable classes as now. Per-session pay counts classes matched by staff id where the class has one, name as fallback.
- [ ] Fixed pay is prorated to the range.

### Task 24: Hide switches that do nothing (D9)

**Files:** `components/packages/PackagesView.tsx`, `components/memberships/MembershipsView.tsx`, `components/staff/StaffView.tsx`, `components/timetable/TimetableView.tsx`.

- [ ] Remove from the forms: Open access, Priority booking, Allow auto-renewal, Restrict to membership holders, plan visibility, staff "Approved" tick, the timetable "Waiting list" panel, and the "coming next" tabs. Stored values are left alone.

---

## Batch H: Small ones

### Task 25: Dates and filters

**Files:** `lib/queries.ts` (`dashboardKpis`, "Plans expiring"), `lib/dashboard/widgets/overview.tsx`, `lib/dashboard/metrics/marketingQueries.ts`, `lib/leads.ts`.

- [ ] "Today" is the Dublin date everywhere on the dashboard.
- [ ] "Plans expiring" excludes fully used packages.
- [ ] Campaign lead counts exclude `inbox_only`; delete uncalled `leadCounts()`.
- [ ] Gym Overview "Revenue trend" uses money received (Task 2).

### Task 26: Initial Q&A trigger

**Files:** `lib/automationModel.ts`, the Welcome Q&A completion path in the member app.

- [ ] Fire `initial_qa_form` on completion and remove its "coming soon" label. Test the emitter.

### Task 27: Final review

- [ ] Whole-branch review of batches A to H against this plan.
- [ ] Update memory: `where-we-left-off.md` and one new memory "wiring-audit-2026-11" listing what was fixed and what still needs seeing with real data.

## Needs real data to confirm (cannot be proven from tests)

- Meta spend on the campaign page (shipped 795e48d8, not yet seen with a real figure).
- A real Stripe refund, full and partial (Task 1).
- A real lead-form lead landing on a campaign (Task 18).
- A real Adonis booking with a treatment and a prepaid session (Task 12).
