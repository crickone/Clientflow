// Run: npm test -- src/lib/clientApp.test.ts
//
// Class visibility in the member app, against a scratch tenant: a private
// ("Just me (internal)") class is not listed in the member's week and the
// member cannot book it; public and all-clients classes are listed and
// bookable. Staff can still book a member into a private class. A member
// cannot book a cancelled class.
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
  const ms = requireLocal("./memberships") as typeof import("./memberships");
  const { clientWeek } = requireLocal("./clientApp") as typeof import("./clientApp");

  const slug = "client-app-visibility-test";
  const scratchDir = path.join(process.cwd(), "data", "tenants", slug);
  fs.rmSync(scratchDir, { recursive: true, force: true });
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const tid = (controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "Client App Visibility Test", `tenants/${slug}/${slug}.db`) as { id: number }).id;

  try {
    getTenantDbById(tid);
    await runWithTenant(tid, async () => {
      const db = getTenantDbById(tid);
      const today = tt.todayIso();
      const classDate = tt.addDaysIso(today, 2);
      const ann = db.insert(schema.clients).values({ firstName: "Ann", lastName: "Test", phone: "0870000201" }).returning().get().id;
      const plan = ms.createMembership({
        name: "Unlimited", priceCents: 10000, billingInterval: "month", billingCount: 1, unlimitedSessions: true,
        sessionsQuantity: 0, visibility: "all", joiningFeeCents: 0, openAccess: false, priorityBooking: false, forSale: true,
      });
      assert.deepEqual(ms.assignMembership({ membershipId: plan.id, clientId: ann, startDate: today }), { ok: true });
      const cls = (name: string, visibility: "public" | "clients" | "private") => tt.createOneOffSession({
        fields: { name, color: "#888888", capacity: 10, visibility }, date: classDate, startTime: "18:00", durationMin: 45,
      }).id;
      const open = cls("Open spin", "public");
      const members = cls("Members HIIT", "clients");
      const hidden = cls("Staff block", "private");
      const bookings = (sessionId: number) =>
        db.select().from(schema.sessionBookings).where(eq(schema.sessionBookings.sessionId, sessionId)).all();

      const listed = clientWeek(ann, classDate).classes.map((c) => c.id);
      assert.ok(listed.includes(open), "public is listed");
      assert.ok(listed.includes(members), "all clients is listed");
      assert.ok(!listed.includes(hidden), "private is not listed");

      assert.deepEqual(tt.bookClientAsMember(hidden, ann), { ok: false, error: "Class not found." });
      assert.equal(bookings(hidden).length, 0, "no booking is made");
      assert.deepEqual(tt.bookClientAsMember(open, ann), { ok: true, newBooking: true });
      assert.deepEqual(tt.bookClientAsMember(open, ann), { ok: true, newBooking: false }, "re-booking is idempotent");
      assert.deepEqual(tt.bookClientAsMember(members, ann), { ok: true, newBooking: true });
      assert.equal(bookings(open).length, 1);

      // Staff can still put a member into a private class.
      assert.equal(tt.bookClient(hidden, ann).ok, true);

      // A cancelled class cannot be booked by a member.
      const off = cls("Cancelled yoga", "public");
      tt.setSessionStatus(off, "cancelled");
      assert.deepEqual(tt.bookClientAsMember(off, ann), { ok: false, error: "This class is cancelled." });
      assert.equal(bookings(off).length, 0);
    });
    console.log("clientApp.test.ts: ok");
  } finally {
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    fs.rmSync(scratchDir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
