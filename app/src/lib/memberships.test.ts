// Run: npm test -- src/lib/memberships.test.ts
//
// A membership's next billing date rolls forward on read, against a scratch
// tenant. The stored next_billing_date is set once at sign-up and never moves;
// the staff list, the detail sheet, the member app and the credits-used
// window all follow the rolled date.
//
// A plan's cycle edit: holders keep the cycle they signed up on (the row's
// snapshot, written on sign-up, or on the edit for rows without one); new
// sign-ups take the new cycle. The client profile's list shows the rolled date.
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
  const { listClientMemberships } = requireLocal("./queries") as typeof import("./queries");
  const { currentBillingDate } = requireLocal("./membershipsModel") as typeof import("./membershipsModel");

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
      assert.equal(listClientMemberships(ann)[0].nextBillingDate, day(14), "client profile");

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
      assert.equal(listClientMemberships(ann)[0].nextBillingDate, null, "client profile: none once cancelled");

      // Plan cycle edits.
      const input = {
        name: "Monthly", priceCents: 5000, billingInterval: "month" as const, billingCount: 1, unlimitedSessions: true,
        sessionsQuantity: 0, visibility: "all" as const, joiningFeeCents: 0, openAccess: false, priorityBooking: false, forSale: true,
      };
      const monthly = ms.createMembership(input);
      const person = (first: string, phone: string) => db.insert(schema.clients).values({ firstName: first, lastName: "Test", phone }).returning().get().id;
      const rowOf = (clientId: number) => db.select().from(schema.clientMemberships).where(eq(schema.clientMemberships.clientId, clientId)).get()!;
      const nextOf = (clientId: number) => ms.listPurchased({}).find((r) => r.clientId === clientId)!.nextBillingDate;

      // Ben signed up before snapshots existed (no cycle on his row); Cara signs up now.
      const ben = person("Ben", "0870000102");
      db.insert(schema.clientMemberships).values({ membershipId: monthly.id, clientId: ben, membershipName: "Monthly", startDate: day(-100), status: "active" }).run();
      const cara = person("Cara", "0870000103");
      ms.assignMembership({ membershipId: monthly.id, clientId: cara, startDate: day(-40) });
      assert.equal(rowOf(ben).billingInterval, null);
      assert.equal(rowOf(cara).billingInterval, "month", "a sign-up snapshots the cycle");
      assert.equal(rowOf(cara).billingCount, 1);

      // A price-only edit writes no snapshot.
      ms.updateMembership(monthly.id, { ...input, priceCents: 5500 });
      assert.equal(rowOf(ben).billingInterval, null);

      // The cycle changes to every 2 weeks: Ben and Cara keep monthly.
      ms.updateMembership(monthly.id, { ...input, billingInterval: "week", billingCount: 2 });
      assert.equal(rowOf(ben).billingInterval, "month", "the old cycle is written onto a holder without one");
      assert.equal(rowOf(ben).billingCount, 1);
      assert.equal(nextOf(ben), currentBillingDate(day(-100), "month", 1, today));
      assert.equal(nextOf(cara), currentBillingDate(day(-40), "month", 1, today));
      assert.equal(ms.getPurchasedMembership(rowOf(ben).id)!.billingInterval, "month", "detail sheet");
      assert.equal(clientMembership(ben)!.nextBillingDate, currentBillingDate(day(-100), "month", 1, today), "member app");

      // Dee signs up after the edit: every 2 weeks.
      const dee = person("Dee", "0870000104");
      ms.assignMembership({ membershipId: monthly.id, clientId: dee, startDate: day(-20) });
      assert.equal(rowOf(dee).billingInterval, "week");
      assert.equal(rowOf(dee).billingCount, 2);
      assert.equal(nextOf(dee), currentBillingDate(day(-20), "week", 2, today));

      // A second edit leaves every existing snapshot alone.
      ms.updateMembership(monthly.id, { ...input, billingInterval: "year", billingCount: 1 });
      assert.equal(rowOf(ben).billingInterval, "month");
      assert.equal(rowOf(dee).billingInterval, "week");
      assert.equal(nextOf(dee), currentBillingDate(day(-20), "week", 2, today));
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
