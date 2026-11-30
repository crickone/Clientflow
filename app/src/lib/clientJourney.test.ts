// Run: npm test -- src/lib/clientJourney.test.ts
//
// A gym member on the client pages, against a scratch business: the profile
// stats count attended classes as visits and sessions, the clients list's
// Active filter uses the lapse rule, and the Journey shows class attendance
// (first and latest), membership start and end, a class package and a
// voucher bought at the desk.
import "./leadFlows/testing/stubs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const requireLocal = createRequire(import.meta.url);

const h = requireLocal("./leadFlows/testing/harness") as typeof import("./leadFlows/testing/harness");
const { runWithTenant } = requireLocal("./db/tenant") as typeof import("./db/tenant");
const { db, schema } = requireLocal("./db") as typeof import("./db");
const { getClientStats, listClients } = requireLocal("./queries") as typeof import("./queries");
const { getClientJourney } = requireLocal("./clientJourney") as typeof import("./clientJourney");
const { toMs } = requireLocal("./journeyModel") as typeof import("./journeyModel");

let n = 0;
const ok = (cond: boolean, name: string) => {
  assert.ok(cond, name);
  n++;
};

const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const s = h.makeScratchTenant("client-journey-test");

(async () => {
  try {
    await runWithTenant(s.tid, async () => {
      const now = Date.now();
      const client = (first: string) =>
        db.insert(schema.clients).values({ firstName: first, lastName: "Example", email: `${first.toLowerCase()}@example.com`, phone: "" }).returning({ id: schema.clients.id }).get().id;
      const attend = (clientId: number, date: string, name: string) => {
        const sid = db.insert(schema.classSessions).values({ date, startTime: "07:00", endTime: "08:00", name }).returning({ id: schema.classSessions.id }).get().id;
        db.insert(schema.sessionBookings).values({ sessionId: sid, clientId, status: "attended" }).run();
      };

      const gina = client("Gina");
      attend(gina, iso(now - 120 * DAY), "Spin");
      attend(gina, iso(now - 60 * DAY), "Yoga");
      attend(gina, iso(now - 3 * DAY), "Circuits");
      db.insert(schema.clientMemberships).values({ clientId: gina, membershipName: "Monthly", priceCents: 4500, startDate: iso(now - 130 * DAY), status: "cancelled", endedAt: new Date(now - 10 * DAY) }).run();
      db.insert(schema.clientMemberships).values({ clientId: gina, membershipName: "Annual", priceCents: 40000, startDate: iso(now - 10 * DAY) }).run();
      db.insert(schema.clientPackages).values({ clientId: gina, packageName: "10 class pass", priceCents: 9000, sessionsTotal: 10, startDate: iso(now - 50 * DAY) }).run();
      db.insert(schema.giftVouchers).values({ code: "TEST-GV-1", purchaserName: "Gina Example", purchaserClientId: gina, valueEur: 50, balanceEur: 50, purchaseDate: iso(now - 20 * DAY), expiryDate: iso(now + 345 * DAY) }).run();
      const quiet = client("Quinn");

      const stats = await getClientStats(gina);
      ok(stats.firstVisit === iso(now - 120 * DAY), "first visit is the first class");
      ok(stats.lastVisit === iso(now - 3 * DAY), "last visit is the latest class");
      ok(stats.totalSessions === 3 && stats.classesAttended === 3, "sessions count classes attended");

      const active = (await listClients({ filter: "active" })).map((c) => c.id);
      const inactive = (await listClients({ filter: "inactive" })).map((c) => c.id);
      ok(active.includes(gina) && !inactive.includes(gina), "a class-going member is active on the clients list");
      ok(inactive.includes(quiet) && !active.includes(quiet), "a client with nothing is inactive");

      const titles = getClientJourney(gina).map((e) => e.title);
      ok(titles.includes("Came to their first class, Spin"), "journey: first class");
      ok(titles.includes("Came to Circuits, their latest class"), "journey: latest class");
      ok(!titles.some((t) => t.includes("Yoga")), "journey: classes in between are left out");
      ok(titles.includes("Started the Monthly membership") && titles.includes("Monthly membership cancelled"), "journey: membership start and end");
      ok(titles.includes("Started the Annual membership") && !titles.includes("Annual membership ended"), "journey: an active membership has no end");
      ok(titles.includes("Started 10 class pass"), "journey: class package");
      ok(titles.includes("Bought a €50 voucher at the desk"), "journey: voucher bought at the desk");

      // A package that waited for its first booking is dated by that class (the ledger's start).
      const wren = client("Wren");
      db.insert(schema.clientPackages).values({ clientId: wren, packageName: "Starter pass", priceCents: 3000, sessionsTotal: 4, startDate: iso(now - 40 * DAY), endDate: iso(now - 10 * DAY), activated: false }).run();
      const sid = db.insert(schema.classSessions).values({ date: iso(now + 2 * DAY), startTime: "07:00", endTime: "08:00", name: "Spin" }).returning({ id: schema.classSessions.id }).get().id;
      db.insert(schema.sessionBookings).values({ sessionId: sid, clientId: wren, status: "booked" }).run();
      const started = getClientJourney(wren).find((e) => e.title === "Started Starter pass");
      ok(!!started && started.at === toMs(iso(now + 2 * DAY)), "journey: a package started by its first booking is dated by that class");
    });
    console.log(`client journey: ${n} checks passed.`);
  } finally {
    s.cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
