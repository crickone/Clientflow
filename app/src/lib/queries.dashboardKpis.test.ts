// Run: npm test -- src/lib/queries.dashboardKpis.test.ts
//
// dashboardKpis on a scratch tenant:
//   1. "today" is the Dublin date (00:30 in Dublin on 2 July is still
//      1 July in UTC; a booking on 2 July is today's);
//   2. "Plans expiring" counts active packages expiring in the next 30 days
//      that still have sessions left, as the front-desk "credits expiring"
//      tile does: a fully used package is not counted.
//   3. "Active clients" is the shared activity rule (lib/clientVisits): a
//      member on an active membership with no appointments counts; a client
//      whose last booking is older than 90 days does not.
//   4. "Cash today" is money received: a gift voucher sold and spent the
//      same day counts once (the sale), the redemption is left out.
import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import { createRequire } from "node:module";
import path from "node:path";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") {
    return { redirect: () => { throw new Error("redirect stub called unexpectedly"); } };
  }
  return realLoad.call(this, request, ...rest);
};

const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("./db/control") as typeof import("./db/control");
  const { runWithTenant } = requireLocal("./db/tenant") as typeof import("./db/tenant");
  const { db, schema } = requireLocal("./db") as typeof import("./db");
  const { dashboardKpis } = requireLocal("./queries") as typeof import("./queries");

  const slug = "dashboard-kpis-test";
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const t = controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "dashboard-kpis-test", `tenants/${slug}/${slug}.db`) as { id: number };
  const cleanup = () => {
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(t.id);
    try {
      fs.rmSync(path.join(process.cwd(), "data", "tenants", slug), { recursive: true, force: true });
    } catch {
      // best effort
    }
  };

  // 23:30 UTC on 1 July = 00:30 on 2 July in Dublin.
  const now = new Date("2026-07-01T23:30:00Z");

  try {
    await runWithTenant(t.id, async () => {
      const client = db.insert(schema.clients).values({ firstName: "Test", lastName: "Client", phone: "1" } as never).returning().get();
      const th = db
        .insert(schema.therapies)
        .values({ name: "HBOT", colourHex: "#112233", defaultDurationMinutes: 60, defaultPriceEur: 80 })
        .returning()
        .get();
      const appt = (date: string, status: string, price = 0) =>
        db
          .insert(schema.appointments)
          .values({ clientId: client.id, date, startTime: "10:00", endTime: "11:00", status, therapyIds: `[${th.id}]`, totalPriceEur: price } as never)
          .run();
      appt("2026-07-02", "confirmed");
      appt("2026-07-02", "completed", 80);
      appt("2026-07-01", "confirmed");

      const pkg = (name: string, total: number, used: number, expiry: string, isActive = true) =>
        db
          .insert(schema.packages)
          .values({
            clientId: client.id,
            therapyId: th.id,
            packageName: name,
            totalSessions: total,
            sessionsUsed: used,
            pricePaidEur: 100,
            purchaseDate: "2026-06-01",
            expiryDate: expiry,
            isActive,
          })
          .run();
      pkg("Sessions left", 5, 2, "2026-07-20");
      pkg("Fully used", 5, 5, "2026-07-15");
      pkg("Inactive", 5, 0, "2026-07-10", false);
      pkg("Too far out", 5, 0, "2026-09-30");
      pkg("Expired yesterday", 5, 0, "2026-07-01");

      const member = db.insert(schema.clients).values({ firstName: "Member", lastName: "Only", phone: "2" } as never).returning().get();
      db.insert(schema.clientMemberships).values({ clientId: member.id, membershipName: "Monthly", startDate: "2026-01-01", status: "active" } as never).run();
      const old = db.insert(schema.clients).values({ firstName: "Old", lastName: "Client", phone: "3" } as never).returning().get();
      db.insert(schema.appointments)
        .values({ clientId: old.id, date: "2026-01-05", startTime: "10:00", endTime: "11:00", status: "completed", therapyIds: `[${th.id}]` } as never)
        .run();

      // 00:20 on 2 July in Dublin: a voucher sold, then spent the same day, plus a card payment.
      const at = new Date(now.getTime() - 10 * 60_000);
      const v = db
        .insert(schema.giftVouchers)
        .values({ code: "KPI-TEST-1", purchaserName: "Buyer", purchaserClientId: client.id, valueEur: 50, balanceEur: 0, purchaseDate: "2026-07-02", expiryDate: "2027-07-02", createdAt: at } as never)
        .returning()
        .get();
      db.insert(schema.payments).values({ clientId: client.id, voucherId: v.id, amountEur: 50, paymentMethod: "voucher", createdAt: at } as never).run();
      db.insert(schema.payments).values({ clientId: client.id, amountEur: 30, paymentMethod: "card", createdAt: at } as never).run();

      const k = await dashboardKpis(now);
      assert.equal(k.activeClients, 2, "membership-only member counts; a client last booked over 90 days ago does not");
      assert.equal(k.todaysCash, 80, "voucher sold (50) + card (30); the same-day redemption is not counted again");
      assert.equal(k.todaysCount, 2, "today's bookings are on the Dublin date");
      assert.equal(k.confirmed, 1);
      assert.equal(k.todaysEarnings, 80, "earnings from sessions completed on the Dublin date");
      assert.equal(k.expiringSoon, 1, "a fully used package is not counted as expiring");
    });
    console.log("queries.dashboardKpis.test.ts: ok");
  } finally {
    cleanup();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
