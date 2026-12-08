// Run: npm test -- src/lib/sessionPackages.test.ts
//
// Gym package credits come from class bookings (D8), against a scratch tenant:
//   - booking a class (the timetable's own bookClient) uses a credit; a
//     no-show or a cancelled booking does not; attended still does;
//   - +/- is an adjustment on top of the bookings, and -1 can take a booking off;
//   - two packages: the oldest one is used first;
//   - "Activate on first booking" activates on the first booking and its
//     validity starts at that class;
//   - a package past its end date reads expired, in the list filter and in
//     the plan's active count;
//   - +1 on a waiting package writes its window, from the class that started
//     it on read or else from today, so it neither snaps back nor expires;
//   - classes before the tenant's counting start neither count nor start a
//     waiting package;
//   - the profile's per-client list matches the Packages page.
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
  if (request === "next/navigation") return { redirect: () => { throw new Error("redirect stub"); }, notFound: () => { throw new Error("notFound stub"); } };
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("./db/control") as typeof import("./db/control");
  const { runWithTenant, getTenantDbById } = requireLocal("./db/tenant") as typeof import("./db/tenant");
  const schema = requireLocal("./db/schema") as typeof import("./db/schema");
  const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
  const tt = requireLocal("./timetable") as typeof import("./timetable");
  const sp = requireLocal("./sessionPackages") as typeof import("./sessionPackages");
  const { addInterval } = requireLocal("./membershipsModel") as typeof import("./membershipsModel");

  const slug = "session-packages-test";
  const scratchDir = path.join(process.cwd(), "data", "tenants", slug);
  fs.rmSync(scratchDir, { recursive: true, force: true });
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const tid = (controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "Session Packages Test", `tenants/${slug}/${slug}.db`) as { id: number }).id;

  try {
    getTenantDbById(tid);
    await runWithTenant(tid, async () => {
      const db = getTenantDbById(tid);
      const today = tt.todayIso();
      const day = (n: number) => tt.addDaysIso(today, n);
      let phoneSeq = 0;
      const client = (first: string) => db.insert(schema.clients).values({ firstName: first, lastName: "Test", phone: `0870000${String(++phoneSeq).padStart(3, "0")}` }).returning().get().id;
      const cls = (n: number, time = "18:00") => tt.createOneOffSession({
        fields: { name: "Spin", color: "#888888", capacity: 10, visibility: "public" },
        date: day(n), startTime: time, durationMin: 45,
      }).id;
      const plan = (over: Partial<import("./sessionPackages").PackageInput>) => sp.createPackagePlan({
        name: "Five class pass", priceCents: 5000, unlimitedSessions: false, sessionsQuantity: 5, unlimitedDuration: false,
        expirationCount: 1, expirationInterval: "month", singlePurchase: false, activateOnFirstBooking: false, autoRenewal: false,
        restrictToMembers: false, visibility: "all", openAccess: false, priorityBooking: false, forSale: true, ...over,
      }).id;
      // The boot migration set the counting start to now; most checks below
      // book past classes, so move it back for them.
      const setCountStart = (ms: number) =>
        db.update(schema.settings).set({ value: JSON.stringify(ms) }).where(eq(schema.settings.key, "package_booking_count_started_at")).run();
      assert.ok(sp.packageCountStartedAt() > 0, "the boot migration writes the counting start");
      setCountStart(1);
      const pkgOf = (clientId: number) => db.select().from(schema.clientPackages).where(eq(schema.clientPackages.clientId, clientId)).all();
      const used = (id: number) => sp.getPurchasedPackage(id)!.sessionsUsed;

      // Bookings use credits.
      const five = plan({});
      const ann = client("Ann");
      assert.deepEqual(sp.assignPackage({ packageId: five, clientId: ann, startDate: day(-5) }), { ok: true });
      const [annPkg] = pkgOf(ann);
      assert.equal(used(annPkg.id), 0);

      const c1 = cls(-3), c2 = cls(-2), c3 = cls(2), c4 = cls(3);
      assert.equal(tt.bookClient(c1, ann).ok, true);
      assert.equal(used(annPkg.id), 1, "a booking uses a credit");
      tt.bookClient(c2, ann);
      tt.bookClient(c3, ann);
      assert.equal(used(annPkg.id), 3);

      const bookingId = (sessionId: number, clientId: number) =>
        db.select().from(schema.sessionBookings).where(eq(schema.sessionBookings.sessionId, sessionId)).all().find((b) => b.clientId === clientId)!.id;
      tt.setBookingStatus(bookingId(c1, ann), "attended");
      assert.equal(used(annPkg.id), 3, "attended still counts");
      tt.setBookingStatus(bookingId(c2, ann), "no_show");
      assert.equal(used(annPkg.id), 3, "a no-show still uses the credit, as on memberships");
      tt.removeBooking(c3, ann);
      assert.equal(used(annPkg.id), 2, "a removed booking gives the credit back");
      tt.bookClient(c4, ann);
      assert.equal(used(annPkg.id), 3);

      // +/- is an adjustment on top.
      sp.adjustPackageCredits(annPkg.id, 1);
      assert.equal(used(annPkg.id), 4);
      assert.equal(pkgOf(ann)[0].sessionsUsed, 1, "the stored column holds only the adjustment");
      sp.adjustPackageCredits(annPkg.id, -1);
      sp.adjustPackageCredits(annPkg.id, -1);
      assert.equal(used(annPkg.id), 2, "-1 can take a booking off");
      sp.adjustPackageCredits(annPkg.id, -1);
      sp.adjustPackageCredits(annPkg.id, -1);
      sp.adjustPackageCredits(annPkg.id, -1);
      assert.equal(used(annPkg.id), 0, "never below 0");
      assert.equal(pkgOf(ann)[0].sessionsUsed, -3);
      sp.adjustPackageCredits(annPkg.id, 2);
      assert.equal(used(annPkg.id), 2);

      // Two packages: the oldest is used first.
      const two = plan({ name: "Two class pass", sessionsQuantity: 2 });
      const ben = client("Ben");
      sp.assignPackage({ packageId: five, clientId: ben, startDate: day(-1) });
      sp.assignPackage({ packageId: two, clientId: ben, startDate: day(-10) });
      const benNewer = pkgOf(ben).find((p) => p.packageId === five)!;
      const benOlder = pkgOf(ben).find((p) => p.packageId === two)!;
      tt.bookClient(cls(1), ben);
      tt.bookClient(cls(2), ben);
      tt.bookClient(cls(3), ben);
      assert.equal(used(benOlder.id), 2, "the oldest fills first");
      assert.equal(used(benNewer.id), 1, "then the newer one");

      // Activate on first booking.
      const waits = plan({ name: "Starts on first class", activateOnFirstBooking: true, expirationCount: 2, expirationInterval: "week" });
      const cara = client("Cara");
      sp.assignPackage({ packageId: waits, clientId: cara, startDate: day(-20) });
      const [caraPkg] = pkgOf(cara);
      assert.equal(caraPkg.activated, false);
      let d = sp.getPurchasedPackage(caraPkg.id)!;
      assert.equal(d.activated, false, "waits for a booking");
      assert.equal(d.status, "active", "a waiting package does not expire, though its stored end date has passed");
      tt.bookClient(cls(1), cara);
      d = sp.getPurchasedPackage(caraPkg.id)!;
      assert.equal(d.activated, true, "the first booking activates it");
      assert.equal(d.startDate, day(1), "validity starts at the first class");
      assert.equal(d.endDate, addInterval(day(1), "week", 2));
      assert.equal(d.sessionsUsed, 1);

      // Past its end date: expired on read.
      const dan = client("Dan");
      sp.assignPackage({ packageId: five, clientId: dan, startDate: day(-40) });
      const [danPkg] = pkgOf(dan);
      assert.ok(danPkg.endDate! < today);
      assert.equal(danPkg.status, "active", "nothing is written");
      assert.equal(sp.getPurchasedPackage(danPkg.id)!.status, "expired");
      const expired = sp.listPurchasedPackages({ status: "expired" }).map((r) => r.id);
      assert.deepEqual(expired, [danPkg.id]);
      const active = sp.listPurchasedPackages({ status: "active" }).map((r) => r.id);
      assert.ok(!active.includes(danPkg.id));
      assert.ok(active.includes(annPkg.id));
      const fiveRow = sp.listPackagePlans().find((p) => p.id === five)!;
      assert.equal(fiveRow.activePayments, 2, "Ann and Ben; Dan's has expired");

      // The profile's list for one client is the Packages page's rows for them.
      assert.deepEqual(sp.listClientGymPackages(ben), sp.listPurchasedPackages({}).filter((r) => r.clientId === ben));
      assert.deepEqual(sp.listClientGymPackages(client("Nobody")), []);

      // +1 after a booking started a waiting package: the read-time window is written.
      const eve = client("Eve");
      sp.assignPackage({ packageId: waits, clientId: eve, startDate: day(-20) });
      const [evePkg] = pkgOf(eve);
      const eveClass = cls(1);
      tt.bookClient(eveClass, eve);
      assert.equal(sp.getPurchasedPackage(evePkg.id)!.startDate, day(1));
      sp.adjustPackageCredits(evePkg.id, 1);
      let stored = pkgOf(eve)[0];
      assert.equal(stored.activated, true);
      assert.equal(stored.startDate, day(1), "the start is the class that started it");
      assert.equal(stored.endDate, addInterval(day(1), "week", 2));
      tt.removeBooking(eveClass, eve);
      d = sp.getPurchasedPackage(evePkg.id)!;
      assert.equal(d.activated, true, "taking the booking off does not send it back to waiting");
      assert.equal(d.startDate, day(1));
      assert.equal(d.status, "active");
      assert.equal(d.sessionsUsed, 1, "the +1 stays");

      // +1 on an old waiting package with no bookings: it starts today, and does not read expired.
      const finn = client("Finn");
      sp.assignPackage({ packageId: waits, clientId: finn, startDate: day(-60) });
      const [finnPkg] = pkgOf(finn);
      sp.adjustPackageCredits(finnPkg.id, 1);
      stored = pkgOf(finn)[0];
      assert.equal(stored.startDate, today);
      assert.equal(stored.endDate, addInterval(today, "week", 2));
      d = sp.getPurchasedPackage(finnPkg.id)!;
      assert.equal(d.status, "active", "not expired by its old stored end date");
      assert.equal(d.activated, true);
      assert.equal(d.sessionsUsed, 1);

      // Counting start: classes before it neither count nor start a waiting package.
      // A booking's created_at is stored to the second; one made in the start's own second still counts.
      const countStart = Date.now();
      setCountStart(countStart);
      const gail = client("Gail");
      sp.assignPackage({ packageId: waits, clientId: gail, startDate: day(-20) });
      const [gailPkg] = pkgOf(gail);
      tt.bookClient(cls(-2), gail);
      d = sp.getPurchasedPackage(gailPkg.id)!;
      assert.equal(d.activated, false, "an old class does not start it");
      assert.equal(d.sessionsUsed, 0, "an old class does not use a credit");
      tt.bookClient(cls(2), gail);
      d = sp.getPurchasedPackage(gailPkg.id)!;
      assert.equal(d.activated, true, "a class after the start does");
      assert.equal(d.startDate, day(2));
      assert.equal(d.sessionsUsed, 1);
      const hugh = client("Hugh");
      sp.assignPackage({ packageId: five, clientId: hugh, startDate: day(-5) });
      const [hughPkg] = pkgOf(hugh);
      sp.adjustPackageCredits(hughPkg.id, 1);
      tt.bookClient(cls(-1), hugh);
      assert.equal(used(hughPkg.id), 1, "the manual count before the start is the adjustment; the old class is not added");

      // A future class booked before the start was counted by hand: not counted again. One booked after counts.
      const ivy = client("Ivy");
      sp.assignPackage({ packageId: five, clientId: ivy, startDate: day(-5) });
      const [ivyPkg] = pkgOf(ivy);
      const early = cls(4), late = cls(5);
      tt.bookClient(early, ivy);
      db.update(schema.sessionBookings)
        .set({ createdAt: new Date(countStart - 86_400_000) })
        .where(eq(schema.sessionBookings.id, bookingId(early, ivy)))
        .run();
      assert.equal(used(ivyPkg.id), 0, "a future class booked before the start does not count");
      tt.bookClient(late, ivy);
      assert.equal(used(ivyPkg.id), 1, "a future class booked after the start counts");

      // Free classes (requiresCredit = false) must not consume package credits or activate waiting packages.
      const freeClass = tt.createOneOffSession({
        fields: { name: "MoveWell Mobility", color: "#4ade80", capacity: 15, visibility: "public", requiresCredit: false },
        date: day(3),
        startTime: "09:00",
        durationMin: 45,
      }).id;
      const jack = client("Jack");
      sp.assignPackage({ packageId: waits, clientId: jack, startDate: day(-5) });
      const [jackPkg] = pkgOf(jack);
      tt.bookClient(freeClass, jack);
      const jackDetail = sp.getPurchasedPackage(jackPkg.id)!;
      assert.equal(jackDetail.activated, false, "free class does not activate waiting package");
      assert.equal(jackDetail.sessionsUsed, 0, "free class does not consume a credit");

      // New LegitFit package plan fields + mutual exclusions.
      const dayPass = sp.createPackagePlan({
        name: "Member 10-Day Booster",
        category: "Strength and Conditioning",
        priceCents: 4500,
        unlimitedSessions: false,
        sessionsQuantity: 4,
        unlimitedDuration: false,
        expirationCount: 10,
        expirationInterval: "day",
        singlePurchase: true,
        activateOnFirstBooking: true,
        autoRenewal: true, // should be forced false because singlePurchase is true
        restrictToMembers: true,
        restrictedMembershipIds: [1, 2],
        visibility: "public",
        openAccess: true,
        priorityBooking: true,
        priorityBookingCount: 12,
        priorityBookingUnit: "hour",
        forSale: true,
      });
      assert.equal(dayPass.expirationInterval, "day");
      assert.equal(dayPass.autoRenewal, false, "singlePurchase disables autoRenewal");
      assert.equal(dayPass.restrictedMembershipIds, "[1,2]");
      assert.equal(dayPass.visibility, "public");
      assert.equal(dayPass.priorityBookingCount, 12);
      assert.equal(dayPass.priorityBookingUnit, "hour");
    });
    console.log("sessionPackages.test.ts: ok");
  } finally {
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    fs.rmSync(scratchDir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
