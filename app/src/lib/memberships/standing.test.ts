// Run: npm test -- src/lib/memberships/standing.test.ts
//
// Boundary tests for the deepened member standing module (lib/memberships/standing.ts):
//   1. Anchored usage period with shifted/frozen billing dates agrees across
//      getPurchasedMembership, timetableRules, and clientApp.
//   2. Missing cycle metadata defaults to 1 month; missing plan row (!plan)
//      yields unlimited sessions (never capped at 1 credit).
//   3. activeMembershipByClient excludes expired, frozen, cancelled, and
//      past-endDate ending memberships while ranking active ahead of ending.
//   4. Single-send and bulk-send billing invite actions share the same
//      rail-agnostic standing predicate: canceled subscriptions ARE eligible,
//      while active, trialing, past_due (either rail), and other-rail active
//      memberships are excluded.
//   5. Canonical transitionClientMembershipStatus clears endDate cleanly on
//      unfreeze/reactivation and stamps/clears endedAt consistently (including
//      via the cancel_membership agent tool).
//   6. Multi-rail policy: single active recurring rail per tenant (Q6=B),
//      blocking switches while live/past_due memberships exist on the current
//      rail (Q7=A), cross-rail mutual exclusion, UK £/Bacs invite formatting,
//      and rail-aware migration stats.
import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import { createRequire } from "node:module";
import path from "node:path";

const sentEmails: Array<{ to: string; subject: string; html: string }> = [];

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/cache") return { revalidatePath: () => {}, revalidateTag: () => {} };
  if (request === "next/navigation") {
    return {
      redirect: () => {
        throw new Error("redirect stub");
      },
      notFound: () => {
        throw new Error("notFound stub");
      },
    };
  }
  if (request === "@/lib/auth") {
    const real = realLoad.call(this, request, ...rest) as Record<string, unknown>;
    return {
      ...real,
      requireUser: async () => ({ id: 1, role: "admin" }),
      requireAdmin: async () => ({ id: 1, role: "admin" }),
    };
  }
  if (request === "@/lib/email") {
    const real = realLoad.call(this, request, ...rest) as Record<string, unknown>;
    return {
      ...real,
      sendEmailForTenant: async (
        _tenantId: number,
        payload: { to: string; subject: string; html: string },
      ) => {
        sentEmails.push({ to: payload.to, subject: payload.subject, html: payload.html });
        return { ok: true };
      },
    };
  }
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

(async () => {
  const prevEnv = {
    STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
    EMAIL_TOKEN_SECRET: process.env.EMAIL_TOKEN_SECRET,
    SESSION_SECRET: process.env.SESSION_SECRET,
    GOCARDLESS_CLIENT_ID: process.env.GOCARDLESS_CLIENT_ID,
    GOCARDLESS_CLIENT_SECRET: process.env.GOCARDLESS_CLIENT_SECRET,
    GOCARDLESS_ENV: process.env.GOCARDLESS_ENV,
  };
  process.env.STRIPE_SECRET_KEY = "sk_test_standing_unit";
  process.env.EMAIL_TOKEN_SECRET = "test-standing-switch-secret-32chars";
  if (!process.env.SESSION_SECRET) process.env.SESSION_SECRET = "test-standing-session-secret-32ch";
  process.env.GOCARDLESS_CLIENT_ID = "gc_standing_client";
  process.env.GOCARDLESS_CLIENT_SECRET = "gc_standing_secret";
  process.env.GOCARDLESS_ENV = "sandbox";

  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { getTenantDbById, runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const schema = requireLocal("../db/schema") as typeof import("../db/schema");
  const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
  const tt = requireLocal("../timetable") as typeof import("../timetable");
  const ms = requireLocal("../memberships") as typeof import("../memberships");
  const { clientMembership } = requireLocal("../clientApp") as typeof import("../clientApp");
  const { clientBookingEligibility } = requireLocal("../timetableRules") as typeof import("../timetableRules");
  const {
    DEFAULT_BILLING_CYCLE,
    evaluateBillingInviteEligibility,
    evaluateSwitchEmailEligibility,
    isActiveOnGoCardless,
    isActiveOnStripe,
    isEligibleForSwitchEmail,
    needsCardSetup,
    resolveMemberBillingStanding,
    resolveMembershipUsage,
    transitionClientMembershipStatus,
  } = requireLocal("./standing") as typeof import("./standing");
  const { computeBillingMigrationStats } = requireLocal("./billingModel") as typeof import("./billingModel");
  const { getTenantBillingRailState, setTenantBillingRail } = requireLocal(
    "./billingRail",
  ) as typeof import("./billingRail");
  const { sendBulkBillingSetupInvites } = requireLocal(
    "./billingInvites",
  ) as typeof import("./billingInvites");
  const { REGION_PRESETS } = requireLocal("../locale/region") as typeof import("../locale/region");
  const { saveTenantRegion } = requireLocal("../locale/regionStore") as typeof import("../locale/regionStore");
  const { removeStripeConnection, saveStripeConnection } = requireLocal(
    "../stripe/connection",
  ) as typeof import("../stripe/connection");
  const { removeGoCardlessConnection, saveGoCardlessConnection } = requireLocal(
    "../gocardless/connection",
  ) as typeof import("../gocardless/connection");
  const { createMembershipSwitchCheckout, handleMembershipCheckoutCompleted } = requireLocal(
    "../stripe/memberships",
  ) as typeof import("../stripe/memberships");
  const { startDirectDebitSetupFlow } = requireLocal(
    "../gocardless/memberships",
  ) as typeof import("../gocardless/memberships");
  const {
    emailBillingSetupLinkAction,
    emailMembershipSwitchLinkAction,
    sendBulkBillingSetupEmailsAction,
    sendBulkMembershipSwitchEmailsAction,
  } = requireLocal("../../app/(app)/memberships/actions") as typeof import("../../app/(app)/memberships/actions");
  const { MEMBERSHIP_TOOLS } = requireLocal(
    "../agents/tools.memberships",
  ) as typeof import("../agents/tools.memberships");

  const slug = "memberships-standing-test";
  const scratchDir = path.join(process.cwd(), "data", "tenants", slug);
  fs.rmSync(scratchDir, { recursive: true, force: true });
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const tid = (
    controlSqlite
      .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
      .get(slug, "Memberships Standing Test", `tenants/${slug}/${slug}.db`) as { id: number }
  ).id;

  try {
    getTenantDbById(tid);
    await runWithTenant(tid, async () => {
      const db = getTenantDbById(tid);
      const today = tt.todayIso();
      const day = (n: number) => tt.addDaysIso(today, n);
      let phoneSeq = 0;

      const makeClient = (first: string, email: string | null = `${first.toLowerCase()}@example.com`) =>
        db
          .insert(schema.clients)
          .values({
            firstName: first,
            lastName: "Standing",
            email,
            phone: `0872000${String(++phoneSeq).padStart(3, "0")}`,
          })
          .returning()
          .get().id;

      const makeClass = (name: string, offsetDays: number, requiresCredit = true) =>
        tt.createOneOffSession({
          fields: {
            name,
            color: "#3b82f6",
            capacity: 20,
            visibility: "public",
            requiresCredit,
          },
          date: day(offsetDays),
          startTime: "18:00",
          durationMin: 60,
        });

      // ── 1. Anchored usage period agrees across getPurchasedMembership, timetableRules, and clientApp ──
      {
        const cappedPlan = ms.createMembership({
          name: "2 Sessions / 4 Weeks",
          priceCents: 9900,
          billingInterval: "week",
          billingCount: 4,
          unlimitedSessions: false,
          sessionsQuantity: 2,
          visibility: "all",
          joiningFeeCents: 0,
          openAccess: false,
          priorityBooking: false,
          forSale: true,
        });

        const shiftedMember = makeClient("Shifted");
        // Started 60 days ago (unshifted 4-wk period would be [day(-4), day(24))),
        // but a freeze/LegitFit migration shifted nextBillingDate to day(10) ->
        // anchored 4-wk window is [day(-18), day(10)).
        const [cm] = db
          .insert(schema.clientMemberships)
          .values({
            membershipId: cappedPlan.id,
            clientId: shiftedMember,
            membershipName: cappedPlan.name,
            priceCents: 9900,
            status: "active",
            startDate: day(-60),
            nextBillingDate: day(10),
            billingInterval: "week",
            billingCount: 4,
          })
          .returning()
          .all();

        // Book 1 class BEFORE shifted window (day -20), 2 classes INSIDE shifted window
        // (day -10 and day -5 — note both would fall OUTSIDE the unshifted period [day(-4), day(24))!),
        // 1 free class inside window, and 1 cancelled booking inside window.
        const beforeWindow = makeClass("Before Shifted", -20);
        const insideOld = makeClass("Inside Shifted Early", -10);
        const insideMid = makeClass("Inside Shifted Mid", -5);
        const freeInside = makeClass("Free Mobility", -2, false);
        const cancelledInside = makeClass("Cancelled S&C", -1);
        tt.bookClient(beforeWindow.id, shiftedMember);
        tt.bookClient(insideOld.id, shiftedMember);
        tt.bookClient(insideMid.id, shiftedMember);
        tt.bookClient(freeInside.id, shiftedMember);
        tt.bookClient(cancelledInside.id, shiftedMember);
        db.update(schema.sessionBookings)
          .set({ status: "cancelled" })
          .where(eq(schema.sessionBookings.sessionId, cancelledInside.id))
          .run();

        const staffDetail = ms.getPurchasedMembership(cm!.id)!;
        const appInfo = clientMembership(shiftedMember)!;

        // Both staff detail and member app MUST agree on the shifted anchored period and count!
        assert.equal(staffDetail.periodStart, day(-18), "staff detail uses anchored start");
        assert.equal(staffDetail.periodEnd, day(10), "staff detail uses anchored end");
        assert.equal(staffDetail.sessionsUsed, 2, "staff detail counts the 2 credit bookings in shifted window");

        assert.equal(appInfo.periodStart, staffDetail.periodStart, "clientApp periodStart matches staff detail");
        assert.equal(appInfo.periodEnd, staffDetail.periodEnd, "clientApp periodEnd matches staff detail");
        assert.equal(appInfo.sessionsUsed, staffDetail.sessionsUsed, "clientApp sessionsUsed matches staff detail");

        // timetableRules MUST agree: 3rd class inside [day(-18), day(10)) is rejected at 2/2 used.
        const thirdInShifted = makeClass("3rd In Shifted", 3);
        const blocked = clientBookingEligibility(shiftedMember, thirdInShifted);
        assert.equal(blocked.ok, false, "timetableRules enforces shifted window cap");
        if (!blocked.ok) assert.equal(blocked.code, "credit_limit_reached");

        // Class on day(12) lands in the next shifted window [day(10), day(38)) and IS allowed!
        const nextShifted = makeClass("Next Shifted Window", 12);
        const allowed = clientBookingEligibility(shiftedMember, nextShifted);
        assert.equal(allowed.ok, true, "timetableRules rolls into next shifted period cleanly");
      }

      // ── 2. Default fallback cycle (1 month) & missing plan row (!plan -> unlimited) ──
      {
        assert.deepEqual(DEFAULT_BILLING_CYCLE, { billingInterval: "month", billingCount: 1 });

        const pureFallback = resolveMembershipUsage(
          { startDate: "2026-01-10", nextBillingDate: null, billingInterval: null, billingCount: null },
          null,
          "2026-06-15",
        );
        assert.equal(pureFallback.billingInterval, "month");
        assert.equal(pureFallback.billingCount, 1);
        assert.equal(pureFallback.usageInterval, "month");
        assert.equal(pureFallback.usageCount, 1);
        assert.equal(pureFallback.unlimitedSessions, true);
        assert.equal(pureFallback.sessionsQuantity, 0);
        assert.deepEqual(
          { start: pureFallback.periodStart, end: pureFallback.periodEnd },
          { start: "2026-06-10", end: "2026-07-10" },
        );

        const orphanClient = makeClient("Orphan");
        const [orphanCm] = db
          .insert(schema.clientMemberships)
          .values({
            membershipId: null,
            clientId: orphanClient,
            membershipName: "Legacy Deleted Plan",
            priceCents: 12000,
            status: "active",
            startDate: day(-5),
            nextBillingDate: null,
            billingInterval: null,
            billingCount: null,
          })
          .returning()
          .all();

        // Book 3 credit-bearing classes in the current period; missing plan MUST be unlimited,
        // never artificially capped at 1 credit, and MUST default to a 1-month cycle everywhere.
        for (const offset of [1, 2, 3]) {
          const s = makeClass(`Orphan Class ${offset}`, offset);
          const elig = clientBookingEligibility(orphanClient, s);
          assert.equal(elig.ok, true, `orphan booking #${offset} must succeed (unlimited when !plan)`);
          tt.bookClient(s.id, orphanClient);
        }

        const staffOrphan = ms.getPurchasedMembership(orphanCm!.id)!;
        const appOrphan = clientMembership(orphanClient)!;
        assert.equal(staffOrphan.billingInterval, "month");
        assert.equal(staffOrphan.billingCount, 1);
        assert.equal(staffOrphan.unlimitedSessions, true);
        assert.equal(staffOrphan.sessionsQuantity, 0);
        assert.equal(staffOrphan.sessionsUsed, 3);

        assert.equal(appOrphan.billingInterval, "month");
        assert.equal(appOrphan.billingCount, 1);
        assert.equal(appOrphan.unlimitedSessions, true);
        assert.equal(appOrphan.sessionsQuantity, 0);
        assert.equal(appOrphan.periodStart, staffOrphan.periodStart);
        assert.equal(appOrphan.periodEnd, staffOrphan.periodEnd);
        assert.equal(appOrphan.sessionsUsed, 3);
      }

      // ── 3. activeMembershipByClient excludes expired/frozen/cancelled/past-ending & ranks cleanly ──
      {
        const expiredOnly = makeClient("ExpiredOnly");
        const frozenOnly = makeClient("FrozenOnly");
        const cancelledOnly = makeClient("CancelledOnly");
        const pastEndingOnly = makeClient("PastEndingOnly");
        const activeEndingOnly = makeClient("ActiveEndingOnly");
        const mixedStanding = makeClient("MixedStanding");

        db.insert(schema.clientMemberships)
          .values([
            {
              clientId: expiredOnly,
              membershipName: "Old Expired",
              status: "expired",
              startDate: day(-90),
              endDate: day(-10),
            },
            {
              clientId: frozenOnly,
              membershipName: "Frozen Plan",
              status: "frozen",
              startDate: day(-30),
              nextBillingDate: day(20),
            },
            {
              clientId: cancelledOnly,
              membershipName: "Cancelled Plan",
              status: "cancelled",
              startDate: day(-30),
            },
            {
              clientId: pastEndingOnly,
              membershipName: "Already Ended",
              status: "ending",
              startDate: day(-60),
              endDate: day(-1),
            },
            {
              clientId: activeEndingOnly,
              membershipName: "Notice Period Plan",
              status: "ending",
              startDate: day(-20),
              endDate: day(10),
            },
            {
              clientId: mixedStanding,
              membershipName: "Old Frozen",
              status: "frozen",
              startDate: day(-90),
            },
            {
              clientId: mixedStanding,
              membershipName: "Ending Plan",
              status: "ending",
              startDate: day(-40),
              endDate: day(15),
            },
            {
              clientId: mixedStanding,
              membershipName: "Current Active",
              status: "active",
              startDate: day(-5),
            },
            {
              clientId: mixedStanding,
              membershipName: "Future Active",
              status: "active",
              startDate: day(20),
            },
          ])
          .run();

        const byClient = ms.activeMembershipByClient();
        assert.equal(byClient.has(expiredOnly), false, "expired membership must not leak into activeMembershipByClient");
        assert.equal(byClient.has(frozenOnly), false, "frozen membership must not leak into activeMembershipByClient");
        assert.equal(byClient.has(cancelledOnly), false, "cancelled membership must not leak into activeMembershipByClient");
        assert.equal(byClient.has(pastEndingOnly), false, "ending membership past endDate must not leak");
        assert.equal(byClient.get(activeEndingOnly), "Notice Period Plan", "in-force ending membership is included");
        assert.equal(
          byClient.get(mixedStanding),
          "Current Active",
          "in-effect active ranks above ending, future active, and frozen",
        );
      }

      // ── 4. Single-send and bulk-send invite eligibility agree across both rails & protect past_due ──
      {
        // Pure predicate checks
        assert.equal(isActiveOnStripe({ stripeSubscriptionId: "sub_1", stripeStatus: "active" }), true);
        assert.equal(isActiveOnStripe({ stripeSubscriptionId: "sub_1", stripeStatus: "trialing" }), true);
        assert.equal(isActiveOnStripe({ stripeSubscriptionId: "sub_1", stripeStatus: "past_due" }), false);
        assert.equal(isActiveOnStripe({ stripeSubscriptionId: "sub_1", stripeStatus: "canceled" }), false);
        assert.equal(isActiveOnStripe({ stripeSubscriptionId: null, stripeStatus: "active" }), false);

        assert.equal(isActiveOnGoCardless({ gocardlessSubscriptionId: "SB_1", gocardlessStatus: "active" }), true);
        assert.equal(isActiveOnGoCardless({ gocardlessSubscriptionId: "SB_1", gocardlessStatus: "past_due" }), false);

        // past_due blocks fresh setup (no duplicate subscriptions); canceled allows re-setup;
        // active GoCardless does NOT need card setup.
        assert.equal(needsCardSetup({ status: "active", stripeSubscriptionId: "sub_1", stripeStatus: "past_due" }), false);
        assert.equal(needsCardSetup({ status: "active", gocardlessSubscriptionId: "SB_1", gocardlessStatus: "past_due" }), false);
        assert.equal(needsCardSetup({ status: "active", gocardlessSubscriptionId: "SB_1", gocardlessStatus: "active" }), false);
        assert.equal(needsCardSetup({ status: "active", stripeSubscriptionId: "sub_1", stripeStatus: "canceled" }), true);
        assert.equal(needsCardSetup({ status: "frozen", stripeSubscriptionId: null, stripeStatus: null }), true);
        assert.equal(needsCardSetup({ status: "active", stripeSubscriptionId: "sub_1", stripeStatus: "active" }), false);
        assert.equal(needsCardSetup({ status: "ending", stripeSubscriptionId: null, stripeStatus: null }), false);

        assert.deepEqual(
          evaluateSwitchEmailEligibility({
            status: "active",
            stripeSubscriptionId: "sub_1",
            stripeStatus: "past_due",
            clientEmail: "pastdue@example.com",
          }),
          { eligible: false, reason: "past_due" },
        );
        assert.deepEqual(
          evaluateSwitchEmailEligibility({
            status: "active",
            gocardlessSubscriptionId: "SB_1",
            gocardlessStatus: "active",
            clientEmail: "dd@example.com",
          }),
          { eligible: false, reason: "already_on_gocardless" },
        );
        assert.equal(
          isEligibleForSwitchEmail({
            status: "active",
            stripeSubscriptionId: "sub_1",
            stripeStatus: "canceled",
            clientEmail: "canceled@example.com",
          }),
          true,
        );
        assert.deepEqual(
          evaluateSwitchEmailEligibility({
            status: "active",
            stripeSubscriptionId: "sub_1",
            stripeStatus: "trialing",
            clientEmail: "trial@example.com",
          }),
          { eligible: false, reason: "already_on_stripe" },
        );

        // Action-level verification: BOTH single-send and bulk-send send to unmigrated & canceled,
        // and BOTH skip/reject past_due, active/trialing Stripe, active GoCardless, and emailless members.
        saveStripeConnection(tid, "acct_test_standing_1", false, {
          id: "acct_test_standing_1",
          charges_enabled: true,
          details_submitted: true,
        });

        const cNoStripe = makeClient("NoStripe", "nostripe@example.com");
        const cPastDue = makeClient("PastDue", "pastdue@example.com");
        const cCanceledSub = makeClient("CanceledSub", "canceledsub@example.com");
        const cActiveStripe = makeClient("ActiveStripe", "activestripe@example.com");
        const cTrialingStripe = makeClient("TrialingStripe", "trialing@example.com");
        const cActiveGc = makeClient("ActiveGc", "activegc@example.com");
        const cNoEmail = makeClient("NoEmail", null);

        const inserted = db
          .insert(schema.clientMemberships)
          .values([
            {
              clientId: cNoStripe,
              membershipName: "Standard",
              priceCents: 10000,
              status: "active",
              startDate: day(-10),
              stripeSubscriptionId: null,
              stripeStatus: null,
            },
            {
              clientId: cPastDue,
              membershipName: "Standard",
              priceCents: 10000,
              status: "active",
              startDate: day(-10),
              stripeSubscriptionId: "sub_past_due_1",
              stripeStatus: "past_due",
            },
            {
              clientId: cCanceledSub,
              membershipName: "Standard",
              priceCents: 10000,
              status: "frozen",
              startDate: day(-10),
              stripeSubscriptionId: "sub_canceled_1",
              stripeStatus: "canceled",
            },
            {
              clientId: cActiveStripe,
              membershipName: "Standard",
              priceCents: 10000,
              status: "active",
              startDate: day(-10),
              stripeSubscriptionId: "sub_active_1",
              stripeStatus: "active",
            },
            {
              clientId: cTrialingStripe,
              membershipName: "Standard",
              priceCents: 10000,
              status: "active",
              startDate: day(-10),
              stripeSubscriptionId: "sub_trialing_1",
              stripeStatus: "trialing",
            },
            {
              clientId: cActiveGc,
              membershipName: "Standard",
              priceCents: 10000,
              status: "active",
              startDate: day(-10),
              gocardlessSubscriptionId: "SB_active_1",
              gocardlessStatus: "active",
            },
            {
              clientId: cNoEmail,
              membershipName: "Standard",
              priceCents: 10000,
              status: "active",
              startDate: day(-10),
              stripeSubscriptionId: null,
              stripeStatus: null,
            },
          ])
          .returning()
          .all();

        const [mNoStripe, mPastDue, mCanceledSub, mActiveStripe, mTrialingStripe, mActiveGc, mNoEmail] = inserted;

        // Single-send checks
        sentEmails.length = 0;
        assert.deepEqual(await emailMembershipSwitchLinkAction(mNoStripe!.id), { ok: true });
        assert.equal((await emailMembershipSwitchLinkAction(mPastDue!.id)).ok, false, "past_due blocked from duplicate setup");
        assert.deepEqual(await emailMembershipSwitchLinkAction(mCanceledSub!.id), { ok: true });
        assert.equal((await emailMembershipSwitchLinkAction(mActiveStripe!.id)).ok, false);
        assert.equal((await emailMembershipSwitchLinkAction(mTrialingStripe!.id)).ok, false);
        assert.equal((await emailMembershipSwitchLinkAction(mActiveGc!.id)).ok, false, "active GoCardless blocked from Stripe card email");
        assert.equal((await emailMembershipSwitchLinkAction(mNoEmail!.id)).ok, false);
        assert.deepEqual(
          sentEmails.map((e) => e.to),
          ["nostripe@example.com", "canceledsub@example.com"],
        );

        // Bulk-send checks on the exact same 7 memberships: MUST match single-send 100%!
        sentEmails.length = 0;
        const bulkRes = await sendBulkMembershipSwitchEmailsAction(inserted.map((m) => m.id));
        assert.deepEqual(bulkRes, { ok: true, sent: 2, skipped: 5, failed: 0 });
        assert.deepEqual(
          sentEmails.map((e) => e.to),
          ["nostripe@example.com", "canceledsub@example.com"],
        );

        // Migration stats count both rails under onAutomaticBilling & exclude active GC + past_due from needsSetup
        const stats = computeBillingMigrationStats(
          inserted.map((r) => ({
            ...r,
            clientEmail: r.id === mNoEmail!.id ? null : `u${r.id}@example.com`,
          })),
          "stripe",
        );
        assert.equal(stats.onStripe, 2);
        assert.equal(stats.onGoCardless, 1);
        assert.equal(stats.onAutomaticBilling, 3);
        assert.equal(stats.pastDue, 1);
        assert.equal(stats.needsSetup, 3); // mNoStripe, mCanceledSub, mNoEmail
        assert.deepEqual(stats.eligibleEmailIds, [mNoStripe!.id, mCanceledSub!.id]);

        // Cancel the test live memberships so Section 6 starts with clean rail counts
        for (const m of [mPastDue!, mActiveStripe!, mTrialingStripe!, mActiveGc!]) {
          transitionClientMembershipStatus(m.id, "cancelled", {
            stripeStatus: m.stripeSubscriptionId ? "canceled" : null,
            gocardlessStatus: m.gocardlessSubscriptionId ? "cancelled" : null,
          });
        }
      }

      // ── 5. Canonical status transitions: unfreezing clears endDate; cancel_membership tool routes through it ──
      {
        const transClient = makeClient("Transition");
        const [cm] = db
          .insert(schema.clientMemberships)
          .values({
            clientId: transClient,
            membershipName: "Monthly Pro",
            priceCents: 15000,
            status: "active",
            startDate: day(-30),
            nextBillingDate: day(10),
          })
          .returning()
          .all();

        const readCm = () =>
          db.select().from(schema.clientMemberships).where(eq(schema.clientMemberships.id, cm!.id)).get()!;

        // active -> ending (sets endDate, keeps endedAt null)
        transitionClientMembershipStatus(cm!.id, "ending", { endDate: day(15), notes: "Notice given" });
        let cur = readCm();
        assert.equal(cur.status, "ending");
        assert.equal(cur.endDate, day(15));
        assert.equal(cur.endedAt, null);

        // ending -> frozen (holds resume date; endDate still on row)
        transitionClientMembershipStatus(cm!.id, "frozen", { nextBillingDate: day(40) });
        cur = readCm();
        assert.equal(cur.status, "frozen");
        assert.equal(cur.nextBillingDate, day(40));

        // frozen -> active (unfreezing MUST clear endDate and endedAt cleanly)
        transitionClientMembershipStatus(cm!.id, "active");
        cur = readCm();
        assert.equal(cur.status, "active");
        assert.equal(cur.endDate, null, "unfreezing clears endDate cleanly");
        assert.equal(cur.endedAt, null);

        // active -> expired -> active (stamps endedAt on expire, clears on reactivate)
        transitionClientMembershipStatus(cm!.id, "expired", { endDate: day(0) });
        cur = readCm();
        assert.equal(cur.status, "expired");
        assert.ok(cur.endedAt instanceof Date, "expire stamps endedAt");
        assert.equal(cur.endDate, day(0));

        transitionClientMembershipStatus(cm!.id, "active");
        cur = readCm();
        assert.equal(cur.status, "active");
        assert.equal(cur.endDate, null, "reactivating clears endDate");
        assert.equal(cur.endedAt, null, "reactivating clears endedAt");

        // Agent cancel_membership tool routes through canonical status transition
        const cancelOut = await MEMBERSHIP_TOOLS.cancel_membership.run(
          { tenantId: tid },
          { clientName: "Transition Standing" },
        );
        const cancelText = typeof cancelOut === "string" ? cancelOut : cancelOut.text;
        const parsed = JSON.parse(cancelText) as { result?: string; error?: string };
        assert.ok(!parsed.error, parsed.error);
        cur = readCm();
        assert.equal(cur.status, "cancelled");
        assert.ok(cur.endedAt instanceof Date, "cancel_membership stamps endedAt via canonical transition");
      }

      // ── 6. Single active recurring rail per tenant, switch blocking, mutual exclusion & UK invites ──
      {
        // Connect GoCardless alongside Stripe: defaults to GoCardless when no live Stripe subs exist.
        saveGoCardlessConnection({
          tenantId: tid,
          organisationId: `OR_STANDING_${Date.now()}`,
          accessToken: "sandbox_standing_token",
          environment: "sandbox",
          email: "owner@standing.ie",
          creditor: {
            id: "CR_STANDING",
            name: "Standing Gym",
            verification_status: "successful",
            scheme_identifiers: [{ scheme: "sepa_core", status: "active" }],
          },
        });

        const stateBoth = getTenantBillingRailState(tid);
        assert.equal(stateBoth.canChooseRail, true);
        assert.equal(stateBoth.activeRail, "gocardless", "defaults to GoCardless when both rails connected");

        const railClient = makeClient("RailMember", "railmember@example.co.uk");
        const [mRail] = db
          .insert(schema.clientMemberships)
          .values({
            clientId: railClient,
            membershipName: "UK Unlimited",
            priceCents: 12900,
            status: "active",
            startDate: day(-5),
            nextBillingDate: day(20),
          })
          .returning()
          .all();

        // While activeRail === "gocardless", launching Stripe card checkout is rejected (rail_not_active)
        const wrongStripe = await createMembershipSwitchCheckout(tid, mRail!.id, {
          successUrl: "https://app.test/m/t?done=1",
          cancelUrl: "https://app.test/m/t?cancelled=1",
        });
        assert.equal(wrongStripe.ok, false);
        if (!wrongStripe.ok) assert.equal(wrongStripe.code, "rail_not_active");

        // Switch tenant region to UK -> unified bulk/single Direct Debit email uses £ and Bacs, NEVER €
        saveTenantRegion(REGION_PRESETS.UK);
        sentEmails.length = 0;
        const ukSingle = await emailBillingSetupLinkAction(mRail!.id);
        assert.deepEqual(ukSingle, { ok: true, rail: "gocardless" });
        assert.equal(sentEmails.length, 1);
        assert.ok(sentEmails[0]!.html.includes("£129"), "UK invite uses £ currency");
        assert.ok(sentEmails[0]!.html.includes("£0"), "UK invite zero-today notice uses £");
        assert.ok(sentEmails[0]!.html.includes("Bacs Direct Debit"), "UK invite names Bacs Direct Debit");
        assert.equal(sentEmails[0]!.html.includes("€"), false, "UK invite never leaks €");
        assert.equal(sentEmails[0]!.html.includes("&euro;"), false, "UK invite never leaks &euro;");

        // Bulk invite via unified action targets GoCardless automatically
        sentEmails.length = 0;
        const ukBulk = await sendBulkBillingSetupEmailsAction([mRail!.id]);
        assert.deepEqual(ukBulk, { ok: true, rail: "gocardless", sent: 1, skipped: 0, failed: 0 });

        // Activate a live GoCardless subscription on mRail -> switching tenant rail to Stripe MUST be blocked (Q7=A)
        db.update(schema.clientMemberships)
          .set({ gocardlessSubscriptionId: "SB_RAIL_1", gocardlessStatus: "active" })
          .where(eq(schema.clientMemberships.id, mRail!.id))
          .run();

        const blockedSwitch = await setTenantBillingRail(tid, "stripe");
        assert.equal(blockedSwitch.ok, false);
        if (!blockedSwitch.ok) {
          assert.equal(blockedSwitch.code, "active_memberships_on_other_rail");
          assert.equal(blockedSwitch.count, 1);
        }

        // Cross-rail checkout webhook race guard: Stripe checkout.session.completed must NOT overwrite active GC row
        const conflictOut = await handleMembershipCheckoutCompleted(
          tid,
          "acct_test_standing_1",
          {
            id: "cs_conflict_1",
            customer: "cus_conflict_1",
            subscription: "sub_conflict_1",
            metadata: { client_membership_id: String(mRail!.id) },
          },
          "evt_conflict_rail_1",
        );
        assert.deepEqual(conflictOut, { status: "ignored" });
        const afterConflict = db
          .select()
          .from(schema.clientMemberships)
          .where(eq(schema.clientMemberships.id, mRail!.id))
          .get()!;
        assert.equal(afterConflict.stripeSubscriptionId, null, "active GoCardless row not overwritten by Stripe webhook");
        assert.equal(resolveMemberBillingStanding(afterConflict).rail, "gocardless");

        // Cancel live GoCardless membership -> switching tenant rail to Stripe now succeeds!
        transitionClientMembershipStatus(mRail!.id, "cancelled", { gocardlessStatus: "cancelled" });
        const okSwitch = await setTenantBillingRail(tid, "stripe");
        assert.deepEqual(okSwitch, { ok: true, activeRail: "stripe" });
        assert.equal(getTenantBillingRailState(tid).activeRail, "stripe");

        // Now GoCardless setup launch is blocked by rail_not_active
        const [mRail2] = db
          .insert(schema.clientMemberships)
          .values({
            clientId: railClient,
            membershipName: "UK Card Plan",
            priceCents: 9900,
            status: "active",
            startDate: day(-1),
          })
          .returning()
          .all();
        const wrongGc = await startDirectDebitSetupFlow(tid, mRail2!.id, {
          redirectUri: "https://app.test/dd/t?done=1",
          exitUri: "https://app.test/dd/t?cancelled=1",
        });
        assert.equal(wrongGc.ok, false);
        if (!wrongGc.ok) assert.equal(wrongGc.code, "rail_not_active");

        // Injectable email adapter test through billingInvites seam directly
        const captured: string[] = [];
        const directBulk = await sendBulkBillingSetupInvites({
          tenantId: tid,
          clientMembershipIds: [mRail2!.id],
          businessName: "UK Gym",
          baseUrl: "https://ukgym.test",
          emailAdapter: {
            sendEmail: async (_t, p) => {
              captured.push(p.html);
              return { ok: true };
            },
          },
        });
        assert.deepEqual(directBulk, { ok: true, rail: "stripe", sent: 1, skipped: 0, failed: 0 });
        assert.equal(captured.length, 1);
        assert.ok(captured[0]!.includes("£99"), "UK Stripe invite also formats in £");

        // Verify pure cross-rail eligibility helper directly
        assert.deepEqual(
          evaluateBillingInviteEligibility(
            { status: "active", stripeSubscriptionId: "sub_x", stripeStatus: "active", clientEmail: "a@b.com" },
            "gocardless",
          ),
          { eligible: false, reason: "already_billed_on_other_rail" },
        );
      }
    });

    console.log("memberships/standing.test.ts: all boundary assertions passed.");
  } finally {
    removeGoCardlessConnection(tid);
    removeStripeConnection(tid);
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    fs.rmSync(scratchDir, { recursive: true, force: true });
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
