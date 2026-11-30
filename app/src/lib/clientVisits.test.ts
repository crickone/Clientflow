// Run: npm test -- src/lib/clientVisits.test.ts
//
// The shared activity and visit rule on a scratch business: a gym member who
// only comes to classes, one on an active membership, a clinic client with a
// completed appointment, one who only paid, and ones with nothing that counts
// (old classes, cancelled or missed appointments, a past class booked but
// never attended).
import "./leadFlows/testing/stubs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const requireLocal = createRequire(import.meta.url);

const h = requireLocal("./leadFlows/testing/harness") as typeof import("./leadFlows/testing/harness");
const { getTenantDbById } = requireLocal("./db/tenant") as typeof import("./db/tenant");
const schema = requireLocal("./db/schema") as typeof import("./db/schema");
const visits = requireLocal("./clientVisits") as typeof import("./clientVisits");

let n = 0;
const ok = (cond: boolean, name: string) => {
  assert.ok(cond, name);
  n++;
};

const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const s = h.makeScratchTenant("client-visits-test");
try {
  const conn = getTenantDbById(s.tid);
  const now = Date.now();
  const client = (first: string) =>
    conn.insert(schema.clients).values({ firstName: first, lastName: "Example", email: `${first.toLowerCase()}@example.com`, phone: "" }).returning({ id: schema.clients.id }).get().id;
  const klass = (date: string, status: "scheduled" | "cancelled" = "scheduled") =>
    conn.insert(schema.classSessions).values({ date, startTime: "07:00", endTime: "08:00", name: "Spin", status }).returning({ id: schema.classSessions.id }).get().id;
  const book = (sessionId: number, clientId: number, status: "booked" | "attended" | "no_show" | "cancelled") =>
    conn.insert(schema.sessionBookings).values({ sessionId, clientId, status }).run();

  // Gina: comes to classes every week, never books an appointment.
  const gina = client("Gina");
  book(klass(iso(now - 200 * DAY)), gina, "attended");
  book(klass(iso(now - 7 * DAY)), gina, "attended");
  book(klass(iso(now + 2 * DAY)), gina, "booked");
  // Mark: an active membership, nothing else.
  const mark = client("Mark");
  conn.insert(schema.clientMemberships).values({ clientId: mark, membershipName: "Monthly", startDate: iso(now - 300 * DAY), status: "active" }).run();
  // Ciara: a completed appointment 10 days ago, and a cancelled one tomorrow.
  const ciara = client("Ciara");
  conn.insert(schema.appointments).values({ clientId: ciara, date: iso(now - 10 * DAY), startTime: "10:00", endTime: "11:00", status: "completed" }).run();
  conn.insert(schema.appointments).values({ clientId: ciara, date: iso(now + DAY), startTime: "10:00", endTime: "11:00", status: "cancelled" }).run();
  // Cathy: only a cancelled appointment tomorrow and a no-show last week.
  const cathy = client("Cathy");
  conn.insert(schema.appointments).values({ clientId: cathy, date: iso(now + DAY), startTime: "10:00", endTime: "11:00", status: "cancelled" }).run();
  conn.insert(schema.appointments).values({ clientId: cathy, date: iso(now - 7 * DAY), startTime: "10:00", endTime: "11:00", status: "no_show" }).run();
  // Paula: a payment last month, nothing else.
  const paula = client("Paula");
  conn.insert(schema.payments).values({ clientId: paula, amountEur: 40, paymentMethod: "card", createdAt: new Date(now - 30 * DAY) }).run();
  // Bob: booked a class last week and never came (still marked booked).
  const bob = client("Bob");
  book(klass(iso(now - 6 * DAY)), bob, "booked");
  // Old: one attended class 200 days ago, a cancelled class booking and a
  // booking on a class that was called off, both last week.
  const old = client("Olive");
  book(klass(iso(now - 200 * DAY)), old, "attended");
  book(klass(iso(now - 5 * DAY)), old, "cancelled");
  book(klass(iso(now - 4 * DAY), "cancelled"), old, "booked");
  // Pat: an expired membership, nothing else.
  const pat = client("Pat");
  conn.insert(schema.clientMemberships).values({ clientId: pat, membershipName: "Monthly", startDate: iso(now - 400 * DAY), status: "expired" }).run();

  const active = visits.activeClientIds(visits.activityCutoff(now), conn);
  ok(active.has(gina), "a member attending classes is active");
  ok(active.has(mark), "a member on an active membership is active");
  ok(active.has(ciara), "a client with a recent appointment is active");
  ok(!active.has(cathy), "a cancelled or no-show appointment is not activity");
  ok(active.has(paula), "a payment in the window is activity");
  ok(!active.has(bob), "a past class booked but not attended is not activity");
  ok(!active.has(old), "a cancelled class booking, or a booking on a cancelled class, is not activity");
  ok(!active.has(pat), "an expired membership is not activity");

  const v = visits.visitsByClient(undefined, conn);
  ok(v.get(gina)?.last === iso(now - 7 * DAY), "last visit is the last attended class, not the upcoming booking");
  ok(v.get(gina)?.first === iso(now - 200 * DAY), "first visit is the first attended class");
  ok(v.get(gina)?.classes === 2, "two classes attended");
  ok(v.get(ciara)?.last === iso(now - 10 * DAY) && v.get(ciara)?.classes === 0, "a completed appointment is a visit");
  ok(!v.has(mark), "a membership alone is not a visit");
  ok(v.get(old)?.last === iso(now - 200 * DAY), "a cancelled class booking is not a visit");

  const one = visits.visitsByClient(gina, conn);
  ok(one.size === 1 && one.get(gina)?.classes === 2, "reads one client");

  const bookings = visits.classBookingsFor(gina, conn);
  ok(bookings.length === 3 && bookings[0].status === "booked" && bookings[0].name === "Spin", "a client's class bookings, newest first");

  console.log(`client visits: ${n} checks passed.`);
} finally {
  s.cleanup();
}
