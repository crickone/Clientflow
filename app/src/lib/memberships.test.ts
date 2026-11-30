// Run: npm test -- src/lib/memberships.test.ts
//
// A membership's next billing date rolls forward on read, against a scratch
// tenant. The stored next_billing_date is set once at sign-up and never moves;
// the staff list, the detail sheet, the member app and the credits-used
// window all follow the rolled date.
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
  const { clientMembership } = requireLocal("./clientApp") as typeof import("./clientApp");

  const slug = "memberships-billing-test";
  const scratchDir = path.join(process.cwd(), "data", "tenants", slug);
  fs.rmSync(scratchDir, { recursive: true, force: true });
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const tid = (controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "Memberships Billing Test", `tenants/${slug}/${slug}.db`) as { id: number }).id;

  try {
    getTenantDbById(tid);
    await runWithTenant(tid, async () => {
      const db = getTenantDbById(tid);
      const today = tt.todayIso();
      const day = (n: number) => tt.addDaysIso(today, n);
      const ann = db.insert(schema.clients).values({ firstName: "Ann", lastName: "Test", phone: "0870000101" }).returning().get().id;

      // Every 4 weeks, 8 classes a period. Started 10 weeks ago: billed at weeks 4
      // and 8, next at week 12 (in 2 weeks). The current period began 2 weeks ago.
      const plan = ms.createMembership({
        name: "Four weekly", priceCents: 6000, billingInterval: "week", billingCount: 4, unlimitedSessions: false,
        sessionsQuantity: 8, visibility: "all", joiningFeeCents: 0, openAccess: false, priorityBooking: false, forSale: true,
      });
      assert.deepEqual(ms.assignMembership({ membershipId: plan.id, clientId: ann, startDate: day(-70) }), { ok: true });
      const row = db.select().from(schema.clientMemberships).where(eq(schema.clientMemberships.clientId, ann)).get()!;
      assert.equal(row.nextBillingDate, day(-42), "the stored date is the first bill, long past");

      assert.equal(ms.listPurchased({})[0].nextBillingDate, day(14), "staff list");
      const d = ms.getPurchasedMembership(row.id)!;
      assert.equal(d.nextBillingDate, day(14), "detail sheet");
      assert.equal(clientMembership(ann)!.nextBillingDate, day(14), "member app");

      // Credits used: only classes in the current period [day(-14), day(14)).
      const cls = (n: number) => tt.createOneOffSession({
        fields: { name: "Spin", color: "#888888", capacity: 10, visibility: "public" }, date: day(n), startTime: "18:00", durationMin: 45,
      }).id;
      for (const n of [-30, -15, -14, -1, 3, 14]) tt.bookClient(cls(n), ann);
      const d2 = ms.getPurchasedMembership(row.id)!;
      assert.equal(d2.periodStart, day(-14));
      assert.equal(d2.periodEnd, day(14));
      assert.equal(d2.sessionsUsed, 3, "day -14, -1 and 3; not the ones before the period or on the next billing day");

      // A cancelled membership has no next billing date.
      ms.setClientMembershipStatus(row.id, "cancelled");
      assert.equal(ms.listPurchased({})[0].nextBillingDate, null);
      assert.equal(clientMembership(ann), null);
    });
    console.log("memberships.test.ts: ok");
  } finally {
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    fs.rmSync(scratchDir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
