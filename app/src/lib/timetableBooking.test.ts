// Run: npm test -- src/lib/timetableBooking.test.ts
//
// End-to-end gym booking rules & credit enforcement against a scratch tenant:
//   1. Active membership booking within 12/4wk limit succeeds; 13th booking rejected.
//   2. Free class (requiresCredit: false, e.g. MoveWell Mobility) succeeds even at
//      12/12 used and does NOT consume a credit.
//   3. Active package-only client ("4 Wk membership not card" with 2 credits left)
//      CAN book 2 classes; 3rd rejected; cancelling refunds a credit.
//   4. Frozen membership client (with no active package) is blocked with "frozen"
//      message; adding an active package allows booking.
//   5. Ending membership client CAN book on/before endDate and is blocked after endDate.
//   6. Per-class 9h cutoff blocks booking 3h before 6am class; 1h cancel cutoff
//      blocks late self-cancel.
//   7. Tenant rules persistence and priority booking lead-time extension.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import Module from "node:module";
import { createRequire } from "node:module";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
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
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("./db/control") as typeof import("./db/control");
  const { runWithTenant, getTenantDbById } = requireLocal("./db/tenant") as typeof import("./db/tenant");
  const schema = requireLocal("./db/schema") as typeof import("./db/schema");
  const { and, eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
  const tt = requireLocal("./timetable") as typeof import("./timetable");
  const ms = requireLocal("./memberships") as typeof import("./memberships");
  const sp = requireLocal("./sessionPackages") as typeof import("./sessionPackages");
  const rulesStore = requireLocal("./timetableRules") as typeof import("./timetableRules");
  const { DEFAULT_GYM_BOOKING_RULES } = requireLocal("./timetableRulesModel") as typeof import("./timetableRulesModel");
  const { clientMembership, clientWeek } = requireLocal("./clientApp") as typeof import("./clientApp");
  const { dublinToMs } = requireLocal("./remindersModel") as typeof import("./remindersModel");

  const slug = "timetable-booking-rules-test";
  const scratchDir = path.join(process.cwd(), "data", "tenants", slug);
  fs.rmSync(scratchDir, { recursive: true, force: true });
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const tid = (
    controlSqlite
      .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
      .get(slug, "Timetable Booking Rules Test", `tenants/${slug}/${slug}.db`) as { id: number }
  ).id;

  try {
    getTenantDbById(tid);
    await runWithTenant(tid, async () => {
      const db = getTenantDbById(tid);
      const today = tt.todayIso();
      const day = (n: number) => tt.addDaysIso(today, n);
      let phoneSeq = 0;
      const makeClient = (first: string) =>
        db
          .insert(schema.clients)
          .values({
            firstName: first,
            lastName: "Member",
            phone: `0871000${String(++phoneSeq).padStart(3, "0")}`,
          })
          .returning()
          .get().id;

      const makeSession = (opts: {
        name: string;
        offsetDays: number;
        startTime?: string;
        requiresCredit?: boolean;
        bookingCutoffMinutes?: number | null;
        cancelCutoffMinutes?: number | null;
      }) =>
        tt.createOneOffSession({
          fields: {
            name: opts.name,
            color: "#3b82f6",
            capacity: 20,
            visibility: "public",
            requiresCredit: opts.requiresCredit ?? true,
            bookingCutoffMinutes: opts.bookingCutoffMinutes ?? null,
            cancelCutoffMinutes: opts.cancelCutoffMinutes ?? null,
          },
          date: day(opts.offsetDays),
          startTime: opts.startTime ?? "18:00",
          durationMin: 60,
        }).id;

      // ── 1 & 2. 12/4wk active membership + free MoveWell Mobility class ──────

      const twelvePlan = ms.createMembership({
        name: "3x Weekly (12 / 4 Wks)",
        category: "Strength and Conditioning",
        priceCents: 14500,
        billingInterval: "week",
        billingCount: 4,
        unlimitedSessions: false,
        sessionsQuantity: 12,
        visibility: "all",
        joiningFeeCents: 0,
        openAccess: false,
        priorityBooking: false,
        forSale: true,
      });

      const alice = makeClient("Alice");
      // Start 5 days ago -> current 4-week period is [day(-5), day(23)).
      assert.deepEqual(
        ms.assignMembership({ membershipId: twelvePlan.id, clientId: alice, startDate: day(-5) }),
        { ok: true },
      );

      const sessionIds: number[] = [];
      for (let i = 1; i <= 13; i++) {
        sessionIds.push(makeSession({ name: `S&C ${i}`, offsetDays: i }));
      }
      for (let i = 0; i < 12; i++) {
        const res = tt.bookClientAsMember(sessionIds[i], alice);
        assert.deepEqual(res, { ok: true, newBooking: true }, `booking #${i + 1} within 12/4wk limit succeeds`);
      }

      // Idempotent repeat tap on an already-booked class still succeeds even at 12/12.
      assert.deepEqual(tt.bookClientAsMember(sessionIds[0], alice), { ok: true, newBooking: false });

      const aliceInfo = clientMembership(alice)!;
      assert.equal(aliceInfo.status, "active");
      assert.equal(aliceInfo.sessionsQuantity, 12);
      assert.equal(aliceInfo.sessionsUsed, 12);
      assert.equal(aliceInfo.unlimitedSessions, false);

      // 13th credit-bearing booking in the same 4-week window is rejected.
      assert.deepEqual(tt.bookClientAsMember(sessionIds[12], alice), {
        ok: false,
        error: "You have used all 12 sessions for this period.",
      });

      // Next 4-week period [day(23), day(51)) within the 30-day window still succeeds!
      const nextPeriodClass = makeSession({ name: "Next Period S&C", offsetDays: 25 });
      assert.deepEqual(tt.bookClientAsMember(nextPeriodClass, alice), { ok: true, newBooking: true });

      // Free class (requiresCredit: false) succeeds even at 12/12 used and does NOT consume a credit.
      const mobility = makeSession({
        name: "MoveWell Mobility",
        offsetDays: 4,
        startTime: "10:00",
        requiresCredit: false,
      });
      assert.deepEqual(tt.bookClientAsMember(mobility, alice), { ok: true, newBooking: true });
      assert.equal(
        clientMembership(alice)!.sessionsUsed,
        12,
        "free mobility class must not consume a membership credit",
      );
      const mobInWeek = clientWeek(alice, day(4)).classes.find((c) => c.id === mobility)!;
      assert.equal(mobInWeek.requiresCredit, false, "clientWeek exposes requiresCredit=false");

      // ── 3. Active package-only client (2 credits) ───────────────────────────

      const fourWkCashPlan = sp.createPackagePlan({
        name: "4 Wk membership not card",
        category: "Gym",
        priceCents: 12000,
        unlimitedSessions: false,
        sessionsQuantity: 2,
        unlimitedDuration: false,
        expirationCount: 4,
        expirationInterval: "week",
        singlePurchase: false,
        activateOnFirstBooking: false,
        autoRenewal: false,
        restrictToMembers: false,
        visibility: "all",
        openAccess: false,
        priorityBooking: false,
        forSale: true,
      });

      const bob = makeClient("Bob");
      assert.equal(clientMembership(bob), null, "Bob has no membership");
      assert.deepEqual(
        sp.assignPackage({ packageId: fourWkCashPlan.id, clientId: bob, startDate: today }),
        { ok: true },
      );

      const p1 = makeSession({ name: "Pack Class 1", offsetDays: 2, startTime: "17:00" });
      const p2 = makeSession({ name: "Pack Class 2", offsetDays: 3, startTime: "17:00" });
      const p3 = makeSession({ name: "Pack Class 3", offsetDays: 4, startTime: "17:00" });

      assert.deepEqual(tt.bookClientAsMember(p1, bob), { ok: true, newBooking: true });
      assert.deepEqual(tt.bookClientAsMember(p2, bob), { ok: true, newBooking: true });

      const thirdPackBooking = tt.bookClientAsMember(p3, bob);
      assert.equal(thirdPackBooking.ok, false, "3rd booking on a 2-credit package is rejected");

      // Cancelling p2 (well outside the 1h cancel cutoff) refunds the credit so p3 succeeds.
      assert.deepEqual(tt.cancelClientBookingAsMember(p2, bob), { ok: true });
      assert.deepEqual(tt.bookClientAsMember(p3, bob), { ok: true, newBooking: true });

      // Activate-on-first-booking package-only client can also book and activates cleanly.
      const waitPlan = sp.createPackagePlan({
        name: "Activate On First",
        priceCents: 6000,
        unlimitedSessions: false,
        sessionsQuantity: 1,
        unlimitedDuration: false,
        expirationCount: 2,
        expirationInterval: "week",
        singlePurchase: false,
        activateOnFirstBooking: true,
        autoRenewal: false,
        restrictToMembers: false,
        visibility: "all",
        openAccess: false,
        priorityBooking: false,
        forSale: true,
      });
      const cara = makeClient("Cara");
      assert.deepEqual(sp.assignPackage({ packageId: waitPlan.id, clientId: cara, startDate: today }), { ok: true });
      assert.deepEqual(tt.bookClientAsMember(p1, cara), { ok: true, newBooking: true });
      assert.equal(sp.listClientGymPackages(cara)[0].activated, true);
      assert.equal(sp.listClientGymPackages(cara)[0].sessionsUsed, 1);
      assert.equal(tt.bookClientAsMember(p2, cara).ok, false, "exhausted 1-credit activated package blocks 2nd class");

      // Client with neither membership nor package is blocked.
      const nobody = makeClient("Nobody");
      assert.deepEqual(tt.bookClientAsMember(p1, nobody), {
        ok: false,
        error: "You need an active membership or session package to book classes.",
      });

      // ── 4. Frozen membership client ─────────────────────────────────────────

      const dan = makeClient("Dan");
      assert.deepEqual(
        ms.assignMembership({ membershipId: twelvePlan.id, clientId: dan, startDate: day(-10) }),
        { ok: true },
      );
      const danRow = db
        .select()
        .from(schema.clientMemberships)
        .where(eq(schema.clientMemberships.clientId, dan))
        .get()!;
      ms.setClientMembershipStatus(danRow.id, "frozen", { nextBillingDate: day(20), notes: "Injury hold" });

      const danMem = clientMembership(dan);
      assert.ok(danMem, "frozen member still sees their membership in /app/membership");
      assert.equal(danMem.status, "frozen");
      assert.equal(danMem.nextBillingDate, day(20));

      const frozenRes = tt.bookClientAsMember(p1, dan);
      assert.equal(frozenRes.ok, false);
      assert.match(frozenRes.error.toLowerCase(), /frozen/);

      // If Dan ALSO holds an active credit package, he CAN book via the package.
      assert.deepEqual(
        sp.assignPackage({ packageId: fourWkCashPlan.id, clientId: dan, startDate: today }),
        { ok: true },
      );
      assert.deepEqual(tt.bookClientAsMember(p1, dan), { ok: true, newBooking: true });

      // ── 5. Ending membership client ─────────────────────────────────────────

      const eva = makeClient("Eva");
      assert.deepEqual(
        ms.assignMembership({ membershipId: twelvePlan.id, clientId: eva, startDate: day(-10) }),
        { ok: true },
      );
      const evaRow = db
        .select()
        .from(schema.clientMemberships)
        .where(eq(schema.clientMemberships.clientId, eva))
        .get()!;
      ms.setClientMembershipStatus(evaRow.id, "ending", { endDate: day(7), notes: "30-day notice" });

      const evaMem = clientMembership(eva);
      assert.ok(evaMem, "ending member sees their membership before endDate");
      assert.equal(evaMem.status, "ending");
      assert.equal(evaMem.endDate, day(7));

      const beforeEnd = makeSession({ name: "Before End", offsetDays: 5 });
      const onEnd = makeSession({ name: "On End", offsetDays: 7 });
      const afterEnd = makeSession({ name: "After End", offsetDays: 8 });

      assert.deepEqual(tt.bookClientAsMember(beforeEnd, eva), { ok: true, newBooking: true });
      assert.deepEqual(tt.bookClientAsMember(onEnd, eva), { ok: true, newBooking: true });
      assert.equal(tt.bookClientAsMember(afterEnd, eva).ok, false, "blocked after ending membership endDate");

      // Prioritization check: active > ending > frozen in clientMembership.
      const frank = makeClient("Frank");
      assert.deepEqual(
        ms.assignMembership({ membershipId: twelvePlan.id, clientId: frank, startDate: day(-20) }),
        { ok: true },
      );
      const frankFirst = db
        .select()
        .from(schema.clientMemberships)
        .where(eq(schema.clientMemberships.clientId, frank))
        .get()!;
      ms.setClientMembershipStatus(frankFirst.id, "frozen");
      const unlimitedPlan = ms.createMembership({
        name: "Unlimited",
        priceCents: 16000,
        billingInterval: "month",
        billingCount: 1,
        unlimitedSessions: true,
        sessionsQuantity: 0,
        visibility: "all",
        joiningFeeCents: 0,
        openAccess: false,
        priorityBooking: false,
        forSale: true,
      });
      assert.deepEqual(
        ms.assignMembership({ membershipId: unlimitedPlan.id, clientId: frank, startDate: today }),
        { ok: true },
      );
      assert.equal(clientMembership(frank)!.status, "active", "active takes priority over frozen");

      // ── 6. Per-class 9h booking cutoff & 1h cancel cutoff ───────────────────

      const earlyDate = day(3);
      const early6am = makeSession({
        name: "6am Strength",
        offsetDays: 3,
        startTime: "06:00",
        bookingCutoffMinutes: 540, // 9 hours
      });
      const earlyStartMs = dublinToMs(earlyDate, "06:00");

      // 3 hours before 6am -> blocked by 9h cutoff.
      assert.deepEqual(
        tt.bookClientAsMember(early6am, frank, earlyStartMs - 3 * 60 * 60_000),
        { ok: false, error: "Booking closes 9 hours before class starts." },
      );

      // 10 hours before 6am -> succeeds.
      assert.deepEqual(
        tt.bookClientAsMember(early6am, frank, earlyStartMs - 10 * 60 * 60_000),
        { ok: true, newBooking: true },
      );

      // Self-cancel 30 minutes before start -> blocked by default 1h cancel cutoff.
      assert.deepEqual(
        tt.cancelClientBookingAsMember(early6am, frank, earlyStartMs - 30 * 60_000),
        {
          ok: false,
          error: "Cancellations close 1 hour before class starts. Contact the gym if you cannot make it.",
        },
      );
      const stillBooked = db
        .select()
        .from(schema.sessionBookings)
        .where(and(eq(schema.sessionBookings.sessionId, early6am), eq(schema.sessionBookings.clientId, frank)))
        .get()!;
      assert.equal(stillBooked.status, "booked", "late cancel leaves booking intact");

      // Self-cancel 90 minutes before start -> succeeds and marks booking cancelled.
      assert.deepEqual(
        tt.cancelClientBookingAsMember(early6am, frank, earlyStartMs - 90 * 60_000),
        { ok: true },
      );
      const nowCancelled = db
        .select()
        .from(schema.sessionBookings)
        .where(and(eq(schema.sessionBookings.sessionId, early6am), eq(schema.sessionBookings.clientId, frank)))
        .get()!;
      assert.equal(nowCancelled.status, "cancelled");

      // ── 7. Tenant rules persistence & priority booking extension ────────────

      assert.deepEqual(rulesStore.getGymBookingRules(), DEFAULT_GYM_BOOKING_RULES);
      const saved = rulesStore.saveGymBookingRules({
        ...DEFAULT_GYM_BOOKING_RULES,
        bookingWindowDays: 14,
        noShowFeeCents: 500,
      });
      assert.equal(saved.bookingWindowDays, 14);
      assert.equal(saved.noShowFeeCents, 500);
      assert.deepEqual(rulesStore.getGymBookingRules(), saved);

      const vipPlan = ms.createMembership({
        name: "VIP Priority",
        priceCents: 18000,
        billingInterval: "month",
        billingCount: 1,
        unlimitedSessions: true,
        sessionsQuantity: 0,
        visibility: "all",
        joiningFeeCents: 0,
        openAccess: false,
        priorityBooking: true,
        priorityBookingCount: 3,
        priorityBookingUnit: "day",
        forSale: true,
      });
      const grace = makeClient("Grace");
      assert.deepEqual(
        ms.assignMembership({ membershipId: vipPlan.id, clientId: grace, startDate: today }),
        { ok: true },
      );

      const farClass = makeSession({ name: "Future Class", offsetDays: 16, startTime: "18:00" });
      const nowForWindow = dublinToMs(today, "12:00");
      assert.deepEqual(tt.bookClientAsMember(farClass, frank, nowForWindow), {
        ok: false,
        error: "Bookings open 14 days in advance.",
      });
      assert.deepEqual(tt.bookClientAsMember(farClass, grace, nowForWindow), {
        ok: true,
        newBooking: true,
      });
    });

    console.log("timetableBooking.test.ts: ok");
  } finally {
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    fs.rmSync(scratchDir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
