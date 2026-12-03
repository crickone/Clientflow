// Run: npm test -- src/lib/appointments/complete.test.ts
//
// Completing a package-booked appointment must deduct its linked package even
// when the modal submits no explicit packageId; completing twice is idempotent;
// undoing a multi-therapy appointment refunds once; direct completed bookings
// deduct immediately; and migration 0016 reconciles historical missed rows.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import Module from "node:module";
import { createRequire } from "node:module";
import { eq } from "drizzle-orm";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") return { redirect: () => { throw new Error("redirect stub"); } };
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("@/lib/db/control");
  const { runWithTenant, getTenantDbById, openTenantDb } = requireLocal("../db/tenant") as typeof import("@/lib/db/tenant");
  const s = requireLocal("../db/schema") as typeof import("@/lib/db/schema");
  const {
    completeAppointment,
    uncompleteAppointment,
    revertCompletedAppointmentTo,
    bookedPackageIdForAppointment,
    isAppointmentPastEndTime,
    autoCompleteDueAppointments,
  } = requireLocal("./complete") as typeof import("./complete");
  const { bookedByPackage } = requireLocal("../packageBalance") as typeof import("../packageBalance");
  const { bookAppointment } = requireLocal("./book") as typeof import("./book");
  const { reconcileCompletedPackageUsage } =
    requireLocal("../db/migrations") as typeof import("@/lib/db/migrations");

  const slug = "appointment-complete-pkg-test";
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const dbFile = `tenants/${slug}/${slug}.db`;
  const { id: tid } = controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "Appointment Complete Pkg Test", dbFile) as { id: number };

  try {
    const tdb = getTenantDbById(tid);
    const { sqlite } = openTenantDb(dbFile);

    const client = tdb.insert(s.clients).values({ firstName: "Jacqui", lastName: "Dowling", phone: "+353860000001" }).returning().get();
    const tSports = tdb.insert(s.therapies).values({ name: "Sports massage", defaultDurationMinutes: 60, defaultPriceEur: 64, colourHex: "#10b981" }).returning().get();
    const tDeep = tdb.insert(s.therapies).values({ name: "Deep tissue massage", defaultDurationMinutes: 60, defaultPriceEur: 64, colourHex: "#3b82f6" }).returning().get();

    const pkg1 = tdb.insert(s.packages).values({
      clientId: client.id, therapyId: tSports.id, packageName: "Black Friday: Sports massage",
      totalSessions: 1, sessionsUsed: 0, pricePaidEur: 64, purchaseDate: "2026-12-01", expiryDate: "2027-03-01",
    }).returning().get();

    const pkgMulti = tdb.insert(s.packages).values({
      clientId: client.id, therapyId: tDeep.id, packageName: "5 Pack Deep Tissue",
      totalSessions: 5, sessionsUsed: 0, pricePaidEur: 280, purchaseDate: "2026-12-01", expiryDate: "2027-03-01",
    }).returning().get();

    await runWithTenant(tid, async () => {
      // 1. Booking paid by package, then completed WITHOUT passing packageId (old bug path).
      const a1 = tdb.insert(s.appointments).values({
        clientId: client.id, date: "2026-12-01", startTime: "10:00", endTime: "11:00",
        status: "scheduled", therapyIds: JSON.stringify([tSports.id]), totalPriceEur: 64,
      }).returning().get();
      tdb.insert(s.payments).values({
        clientId: client.id, appointmentId: a1.id, packageId: pkg1.id, amountEur: 0, paymentMethod: "package",
      }).run();

      assert.equal(bookedPackageIdForAppointment(a1.id), pkg1.id, "finds linked package on booking");

      const res1 = completeAppointment({ appointmentId: a1.id });
      assert.equal(res1.alreadyCompleted, false);
      assert.equal(res1.packageIdUsed, pkg1.id);

      const pkg1After = tdb.select().from(s.packages).where(eq(s.packages.id, pkg1.id)).get()!;
      assert.equal(pkg1After.sessionsUsed, 1, "booked package credit deducted automatically on completion");

      const sess1 = tdb.select().from(s.sessions).where(eq(s.sessions.appointmentId, a1.id)).all();
      assert.equal(sess1.length, 1);
      assert.equal(sess1[0]!.packageId, pkg1.id, "session row links back to deducted package");

      // 2. Completing an already-completed appointment is idempotent (no double deduction).
      const res1Dup = completeAppointment({ appointmentId: a1.id, packageId: pkg1.id });
      assert.equal(res1Dup.alreadyCompleted, true);
      assert.equal(
        tdb.select().from(s.packages).where(eq(s.packages.id, pkg1.id)).get()!.sessionsUsed,
        1,
        "idempotent completion does not double-deduct",
      );

      // 3. Multi-therapy appointment paid by 1 package: completes +1, uncompletes -1 (never -2).
      const a2 = tdb.insert(s.appointments).values({
        clientId: client.id, date: "2026-12-02", startTime: "12:00", endTime: "13:00",
        status: "scheduled", therapyIds: JSON.stringify([tSports.id, tDeep.id]), totalPriceEur: 56,
      }).returning().get();
      tdb.insert(s.payments).values({
        clientId: client.id, appointmentId: a2.id, packageId: pkgMulti.id, amountEur: 0, paymentMethod: "package",
      }).run();
      // Start at 2 used so a buggy -2 undo would drop to 0 instead of 2.
      tdb.update(s.packages).set({ sessionsUsed: 2 }).where(eq(s.packages.id, pkgMulti.id)).run();

      completeAppointment({ appointmentId: a2.id });
      assert.equal(tdb.select().from(s.packages).where(eq(s.packages.id, pkgMulti.id)).get()!.sessionsUsed, 3);
      assert.equal(tdb.select().from(s.sessions).where(eq(s.sessions.appointmentId, a2.id)).all().length, 2);

      uncompleteAppointment(a2.id);
      assert.equal(
        tdb.select().from(s.packages).where(eq(s.packages.id, pkgMulti.id)).get()!.sessionsUsed,
        2,
        "undoing multi-therapy appointment refunds exactly 1 package credit",
      );
      assert.equal(tdb.select().from(s.sessions).where(eq(s.sessions.appointmentId, a2.id)).all().length, 0);

      // 4. Cash-booked appointment completed without selecting a package touches no package.
      const aCash = tdb.insert(s.appointments).values({
        clientId: client.id, date: "2026-12-02", startTime: "14:00", endTime: "15:00",
        status: "scheduled", therapyIds: JSON.stringify([tDeep.id]), totalPriceEur: 64,
      }).returning().get();
      tdb.insert(s.payments).values({
        clientId: client.id, appointmentId: aCash.id, packageId: null, amountEur: 64, paymentMethod: "cash",
      }).run();
      completeAppointment({ appointmentId: aCash.id });
      assert.equal(tdb.select().from(s.packages).where(eq(s.packages.id, pkgMulti.id)).get()!.sessionsUsed, 2);

      // 5. Booking created directly with status: "completed" on a package deducts immediately.
      const bookedDirect = await bookAppointment({
        clientId: client.id,
        date: "2026-12-08",
        startTime: "10:00",
        durationMinutes: 60,
        therapyIds: [tDeep.id],
        totalPriceEur: 56,
        paymentMethod: "package",
        packageId: pkgMulti.id,
        status: "completed",
        override: true,
      });
      assert.equal(bookedDirect.ok, true, "direct completed package booking succeeds");
      if (bookedDirect.ok) {
        assert.equal(
          tdb.select().from(s.packages).where(eq(s.packages.id, pkgMulti.id)).get()!.sessionsUsed,
          3,
          "direct completed booking deducts package credit immediately",
        );
        assert.equal(
          tdb.select().from(s.sessions).where(eq(s.sessions.appointmentId, bookedDirect.id)).all().length,
          1,
          "direct completed booking logs its session row",
        );
      }

      // 6. Migration 0016 backfills historical completed package bookings with NULL session packageId.
      const pkgHistoric = tdb.insert(s.packages).values({
        clientId: client.id, therapyId: tSports.id, packageName: "Historic Black Friday",
        totalSessions: 1, sessionsUsed: 0, pricePaidEur: 64, purchaseDate: "2026-12-01", expiryDate: "2027-03-01",
      }).returning().get();
      const aHist = tdb.insert(s.appointments).values({
        clientId: client.id, date: "2026-12-01", startTime: "16:00", endTime: "17:00",
        status: "completed", therapyIds: JSON.stringify([tSports.id]), totalPriceEur: 64,
      }).returning().get();
      tdb.insert(s.payments).values({
        clientId: client.id, appointmentId: aHist.id, packageId: pkgHistoric.id, amountEur: 0, paymentMethod: "package",
      }).run();
      tdb.insert(s.sessions).values({
        appointmentId: aHist.id, clientId: client.id, therapyId: tSports.id,
        date: "2026-12-01", durationMinutes: 60, packageId: null,
      }).run();

      const fixedCount = reconcileCompletedPackageUsage(sqlite);
      assert.equal(fixedCount, 1, "reconciles the 1 missed historical package booking");
      assert.equal(tdb.select().from(s.packages).where(eq(s.packages.id, pkgHistoric.id)).get()!.sessionsUsed, 1);
      assert.equal(tdb.select().from(s.sessions).where(eq(s.sessions.appointmentId, aHist.id)).get()!.packageId, pkgHistoric.id);

      // Re-running reconciliation is a safe no-op.
      assert.equal(reconcileCompletedPackageUsage(sqlite), 0, "second reconcile pass is a no-op");

      // 7. Pure past-end-time check respects the 15-minute grace window in Dublin time.
      const noonDublinUtc = Date.parse("2026-12-03T12:00:00Z"); // 12:00 GMT in Dec
      assert.equal(isAppointmentPastEndTime("2026-12-03", "11:45", noonDublinUtc, 15), true, "exactly 15 min past end is due");
      assert.equal(isAppointmentPastEndTime("2026-12-03", "11:46", noonDublinUtc, 15), false, "14 min past end waits for grace window");
      assert.equal(isAppointmentPastEndTime("2026-12-02", "23:59", noonDublinUtc, 15), true, "yesterday is always past");
      assert.equal(isAppointmentPastEndTime("2026-12-04", "09:00", noonDublinUtc, 15), false, "tomorrow is never past");

      // 8. Auto-complete assumes attended once endTime + 15m passes, then No-show refunds the package credit.
      const pkgAuto = tdb.insert(s.packages).values({
        clientId: client.id, therapyId: tSports.id, packageName: "Auto Complete Pack",
        totalSessions: 1, sessionsUsed: 0, pricePaidEur: 64, purchaseDate: "2026-12-01", expiryDate: "2027-03-01",
      }).returning().get();
      const aPast = tdb.insert(s.appointments).values({
        clientId: client.id, date: "2026-12-03", startTime: "10:00", endTime: "11:00",
        status: "confirmed", therapyIds: JSON.stringify([tSports.id]), totalPriceEur: 64,
      }).returning().get();
      tdb.insert(s.payments).values({
        clientId: client.id, appointmentId: aPast.id, packageId: pkgAuto.id, amountEur: 0, paymentMethod: "package",
      }).run();
      const aFuture = tdb.insert(s.appointments).values({
        clientId: client.id, date: "2026-12-03", startTime: "14:00", endTime: "15:00",
        status: "scheduled", therapyIds: JSON.stringify([tSports.id]), totalPriceEur: 64,
      }).returning().get();

      const autoCount = await autoCompleteDueAppointments(tid, noonDublinUtc);
      assert.equal(autoCount, 1, "auto-completes only the appointment past its end time");
      assert.equal(tdb.select().from(s.appointments).where(eq(s.appointments.id, aPast.id)).get()!.status, "completed");
      assert.equal(tdb.select().from(s.appointments).where(eq(s.appointments.id, aFuture.id)).get()!.status, "scheduled");
      assert.equal(tdb.select().from(s.packages).where(eq(s.packages.id, pkgAuto.id)).get()!.sessionsUsed, 1);

      // Now mark the auto-completed appointment as No-show -> removes session & refunds credit to 0 used / 0 booked.
      revertCompletedAppointmentTo(aPast.id, "no_show");
      assert.equal(tdb.select().from(s.appointments).where(eq(s.appointments.id, aPast.id)).get()!.status, "no_show");
      assert.equal(tdb.select().from(s.sessions).where(eq(s.sessions.appointmentId, aPast.id)).all().length, 0);
      assert.equal(tdb.select().from(s.packages).where(eq(s.packages.id, pkgAuto.id)).get()!.sessionsUsed, 0, "no-show refunds package credit");
      assert.equal(bookedByPackage([pkgAuto.id]).get(pkgAuto.id) ?? 0, 0, "no-show does not hold package credit as booked");
    });

    console.log("appointments/complete.test.ts: all checks passed.");
  } finally {
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    try {
      fs.rmSync(path.join(process.cwd(), "data", "tenants", slug), { recursive: true, force: true });
    } catch {
      // best effort
    }
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
