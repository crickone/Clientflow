// Run: npm test -- src/lib/clients/directory.test.ts
//
// The Members list's facts against a scratch business: a member who only
// goes to classes shows a real last-attended date, someone with nothing
// booked shows "None booked", nobody who attended a class shows as never
// visited, appointments count as visits, and the plan column picks the
// current membership or package. Placeholder names only.
import "../leadFlows/testing/stubs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const requireLocal = createRequire(import.meta.url);

const h = requireLocal("../leadFlows/testing/harness") as typeof import("../leadFlows/testing/harness");
const { runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
const { db, schema } = requireLocal("../db") as typeof import("../db");
const { directoryFacts, allClientIds } = requireLocal("./directory") as typeof import("./directory");
const { activeClientIds, activityCutoff } = requireLocal("../clientVisits") as typeof import("../clientVisits");
const model = requireLocal("./directoryModel") as typeof import("./directoryModel");
const { VOCAB } = requireLocal("../vocabulary") as typeof import("../vocabulary");
const { PACKAGE_COUNT_START_KEY } = requireLocal("../sessionPackagesModel") as typeof import("../sessionPackagesModel");
const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");

let n = 0;
const ok = (cond: boolean, name: string) => {
  assert.ok(cond, name);
  n++;
};

// 12:00 in Dublin (summer time) on Wednesday 10 June 2026.
const NOW = Date.UTC(2026, 5, 10, 11, 0);
const TODAY = "2026-06-10";
const day = (offset: number) => model.addDaysIso(TODAY, offset);
const s = h.makeScratchTenant("client-directory-test");

(async () => {
  try {
    await runWithTenant(s.tid, async () => {
      let seq = 0;
      const person = () => {
        seq++;
        return db.insert(schema.clients).values({ firstName: "Test", lastName: `Member ${seq}`, phone: "" }).returning({ id: schema.clients.id }).get().id;
      };
      const klass = (date: string, startTime: string, name: string, status: "scheduled" | "cancelled" = "scheduled") =>
        db.insert(schema.classSessions).values({ date, startTime, endTime: "23:00", name, status, capacity: 10 }).returning({ id: schema.classSessions.id }).get().id;
      const book = (clientId: number, sessionId: number, status: "booked" | "attended" | "no_show" | "cancelled") =>
        db.insert(schema.sessionBookings).values({ sessionId, clientId, status }).run();
      const therapy = db.insert(schema.therapies).values({ name: "Treatment A", colourHex: "#888888", defaultDurationMinutes: 60, defaultPriceEur: 50 }).returning({ id: schema.therapies.id }).get().id;
      const appt = (clientId: number, date: string, startTime: string, status: "scheduled" | "confirmed" | "completed" | "cancelled" | "no_show") =>
        db.insert(schema.appointments).values({ clientId, date, startTime, endTime: "23:30", status, therapyIds: JSON.stringify([therapy]) }).returning({ id: schema.appointments.id }).get().id;

      // A member who only goes to classes.
      const classGoer = person();
      book(classGoer, klass(day(-9), "07:00", "Strength"), "attended");
      book(classGoer, klass(day(-2), "18:00", "Conditioning"), "attended");
      book(classGoer, klass(day(-1), "07:00", "Pilates"), "no_show");
      book(classGoer, klass(day(3), "09:30", "Mobility", "cancelled"), "booked");
      book(classGoer, klass(day(5), "18:00", "Open gym"), "booked");
      book(classGoer, klass(day(2), "18:00", "Stretch"), "cancelled");
      db.insert(schema.clientMemberships).values({ clientId: classGoer, membershipName: "Unlimited monthly", priceCents: 5000, startDate: day(-60) }).run();

      // Attended a class today earlier, and booked one later today.
      const today = person();
      book(today, klass(TODAY, "07:00", "Early strength"), "attended");
      book(today, klass(TODAY, "18:00", "Late strength"), "booked");
      // A class booked for earlier today that has started is not "next".
      book(today, klass(TODAY, "11:30", "Midday"), "booked");

      // Nothing at all.
      const nobody = person();

      // A clinic client: past appointments, one cancelled, one in the future.
      const client = person();
      appt(client, day(-20), "10:00", "completed");
      appt(client, day(-4), "15:00", "confirmed"); // booked, and its time has gone by: a visit
      appt(client, day(-1), "10:00", "cancelled");
      appt(client, day(-1), "11:00", "no_show");
      const upcoming = appt(client, day(6), "14:00", "scheduled");
      appt(client, day(9), "14:00", "confirmed");
      // A prepaid package with one session booked on it.
      const pkg = db.insert(schema.packages).values({ clientId: client, therapyId: therapy, packageName: "Six session pack", totalSessions: 6, sessionsUsed: 2, pricePaidEur: 300, purchaseDate: day(-30), expiryDate: day(200) }).returning({ id: schema.packages.id }).get().id;
      db.insert(schema.payments).values({ clientId: client, appointmentId: upcoming, packageId: pkg, amountEur: 50, paymentMethod: "package" }).run();

      // An appointment and a class: the latest of the two wins, and the earliest next.
      const both = person();
      appt(both, day(-3), "09:00", "completed");
      book(both, klass(day(-5), "07:00", "Strength"), "attended");
      appt(both, day(4), "09:00", "scheduled");
      book(both, klass(day(1), "07:00", "Strength"), "booked");

      // Packages: one ending soon, one used up, one expired, one class pack.
      const ending = person();
      db.insert(schema.packages).values({ clientId: ending, therapyId: therapy, packageName: "Three session pack", totalSessions: 3, sessionsUsed: 1, pricePaidEur: 150, purchaseDate: day(-100), expiryDate: day(10) }).run();
      const usedUp = person();
      db.insert(schema.packages).values({ clientId: usedUp, therapyId: therapy, packageName: "Used pack", totalSessions: 3, sessionsUsed: 3, pricePaidEur: 150, purchaseDate: day(-30), expiryDate: day(100) }).run();
      const expired = person();
      db.insert(schema.packages).values({ clientId: expired, therapyId: therapy, packageName: "Old pack", totalSessions: 3, sessionsUsed: 0, pricePaidEur: 150, purchaseDate: day(-400), expiryDate: day(-1) }).run();
      const classPack = person();
      db.insert(schema.clientPackages).values({ clientId: classPack, packageName: "10 class pack", priceCents: 9000, sessionsTotal: 10, startDate: day(-10), endDate: day(80) }).run();
      book(classPack, klass(day(-6), "07:00", "Strength"), "attended");
      book(classPack, klass(day(2), "07:00", "Strength"), "booked");
      const cancelledMember = person();
      db.insert(schema.clientMemberships).values({ clientId: cancelledMember, membershipName: "Old membership", priceCents: 5000, startDate: day(-200), status: "cancelled" }).run();
      const frozenMember = person();
      db.insert(schema.clientMemberships).values({ clientId: frozenMember, membershipName: "Paused 3x", priceCents: 9900, startDate: day(-90), nextBillingDate: day(14), status: "frozen" }).run();
      const endingMember = person();
      db.insert(schema.clientMemberships).values({ clientId: endingMember, membershipName: "Ending 2x", priceCents: 7900, startDate: day(-60), endDate: day(12), status: "ending" }).run();

      // A new business's ledger counts classes from the day it was set up; these
      // test classes are dated before that, so count every booking.
      db.delete(schema.settings).where(eq(schema.settings.key, PACKAGE_COUNT_START_KEY)).run();

      const facts = directoryFacts(NOW);
      const f = (id: number) => facts.get(id) ?? model.NO_FACTS;
      const gym = model.directoryLabels("gym", VOCAB.gym);

      // Class-only member.
      const cg = f(classGoer);
      ok(cg.last?.kind === "class" && cg.last.date === day(-2) && cg.last.name === "Conditioning", "class-only member: last attended is their latest attended class");
      ok(model.phoneLastLine(cg.last, TODAY, gym) !== gym.neverPhone, "class-only member does not read as never attended");
      ok(cg.next?.date === day(5) && cg.next.name === "Open gym", "next booking skips cancelled bookings and cancelled classes");
      ok(cg.plan?.kind === "membership" && cg.plan.name === "Unlimited monthly" && cg.plan.state === "active", "current membership");

      // Today.
      const t = f(today);
      ok(t.last?.date === TODAY && t.last.time === "07:00" && model.lastText(t.last, TODAY) === "Today, 07:00", "attended today shows the time");
      ok(t.next?.name === "Late strength", "a class that has started is not next; the later one is");

      // Nothing.
      ok(f(nobody).last === null && f(nobody).next === null && f(nobody).plan === null, "nothing booked, no plan, no visit");
      ok(gym.noneBooked === "None booked", "the empty next booking reads None booked");

      // Clinic client.
      const c = f(client);
      ok(c.last?.kind === "appointment" && c.last.date === day(-4) && c.last.name === "Treatment A", "a booked appointment whose time has gone by counts; cancelled and no-show do not");
      ok(c.next?.kind === "appointment" && c.next.id === upcoming && c.next.name === "Treatment A", "next appointment with its treatment");
      ok(c.plan?.kind === "package" && c.plan.name === "Six session pack" && c.plan.left === 3 && c.plan.state === "active", "prepaid package: sessions left hold the one booked");

      // Appointment and class together.
      const b = f(both);
      ok(b.last?.kind === "appointment" && b.last.date === day(-3), "last is the later of appointment and class");
      ok(b.next?.kind === "class" && b.next.date === day(1), "next is the earlier of appointment and class");

      // Plans.
      ok(f(ending).plan?.state === "ending" && f(ending).plan?.endDate === day(10), "a package ending within 30 days is ending soon, with its date");
      ok(f(usedUp).plan === null, "a used-up package is not a current plan");
      ok(f(expired).plan === null, "an expired package is not a current plan");
      const cp = f(classPack).plan;
      ok(cp?.kind === "package" && cp.name === "10 class pack" && cp.left === 8, "class pack: attended and booked classes are used");
      ok(f(cancelledMember).plan === null, "a cancelled membership is not a current plan");
      ok(f(frozenMember).plan?.name === "Paused 3x" && f(frozenMember).plan?.state === "frozen", "a frozen membership is surfaced cleanly");
      ok(f(endingMember).plan?.name === "Ending 2x" && f(endingMember).plan?.state === "ending" && f(endingMember).plan?.endDate === day(12), "an ending membership in force is surfaced cleanly");

      // Nobody who attended a class reads as never visited.
      const attendedRows = db.select().from(schema.sessionBookings).where(eq(schema.sessionBookings.status, "attended")).all();
      ok(attendedRows.length > 0, "there are attended classes to check");
      for (const r of attendedRows) {
        const last = f(r.clientId).last;
        ok(last !== null && model.phoneLastLine(last, TODAY, gym) !== gym.neverPhone, `client ${r.clientId} with an attended class has a last-attended date`);
      }

      // Active / Lapsed split, the list's filter rule.
      const ids = allClientIds();
      const active = activeClientIds(activityCutoff(NOW));
      const people = ids.map((id) => ({ id }));
      const lapsed = model.filterByActivity(people, active, "lapsed").map((p) => p.id);
      ok(active.has(classGoer) && !lapsed.includes(classGoer), "a class-going member is active");
      ok(lapsed.includes(nobody), "someone with nothing is lapsed");
      ok(model.filterByActivity(people, active, "active").length + lapsed.length === ids.length, "active plus lapsed is everyone");
    });
    console.log(`client directory: ${n} checks passed.`);
  } finally {
    s.cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
