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
//     the plan's active count.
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
      assert.equal(used(annPkg.id), 2, "a no-show does not");
      tt.removeBooking(c3, ann);
      assert.equal(used(annPkg.id), 1, "a removed booking gives the credit back");
      tt.bookClient(c4, ann);
      assert.equal(used(annPkg.id), 2);

      // +/- is an adjustment on top.
      sp.adjustPackageCredits(annPkg.id, 1);
      assert.equal(used(annPkg.id), 3);
      assert.equal(pkgOf(ann)[0].sessionsUsed, 1, "the stored column holds only the adjustment");
      sp.adjustPackageCredits(annPkg.id, -1);
      sp.adjustPackageCredits(annPkg.id, -1);
      assert.equal(used(annPkg.id), 1, "-1 can take a booking off");
      sp.adjustPackageCredits(annPkg.id, -1);
      sp.adjustPackageCredits(annPkg.id, -1);
      assert.equal(used(annPkg.id), 0, "never below 0");
      assert.equal(pkgOf(ann)[0].sessionsUsed, -2);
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
