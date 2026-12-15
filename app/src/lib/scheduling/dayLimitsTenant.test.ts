// Run: npm test -- src/lib/scheduling/dayLimitsTenant.test.ts
//
// Daily treatment limits and the closing rule on a scratch tenant, through
// every place that offers or checks a time: the booking screen's free times
// (GET /api/appointments/free-slots), the hand-typed booking check
// (check on the day plan) with and without the staff override, the booking
// function behind POST /api/appointments, the lead engine search behind
// offer_slots (findFreeSlots), and Adonis's create_appointment,
// reschedule_appointment and book_consultation, which never override.
import Module from "node:module";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
// Counts how often the daily limits are read, so the test can see the
// free-slot screen and the lead engine load them once per search.
let limitLoads = 0;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "@/lib/api/guard") return { guard: async () => null };
  if (request === "@/lib/scheduling/dayLimitRepo") {
    const real = realLoad.call(this, request, ...rest) as typeof import("./dayLimitRepo");
    return {
      ...real,
      listDayLimits: () => {
        limitLoads++;
        return real.listDayLimits();
      },
    };
  }
  return realLoad.call(this, request, ...rest);
};

import "@/lib/leadFlows/testing/stubs";

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";

import { runWithTenant } from "@/lib/db/tenant";
import { db } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { makeScratchTenant } from "@/lib/leadFlows/testing/harness";
import { setKey } from "@/lib/settings";

interface Slot { time: string; free: boolean; reason?: string; canOverride?: boolean }
interface Body { ok: boolean; slots: Slot[] }

const SLUG = "day-limits-test";
fs.rmSync(path.join(process.cwd(), "data", "tenants", SLUG), { recursive: true, force: true });
const scratch = makeScratchTenant(SLUG);

// Thu 2030-01-10 and Fri 2030-01-11, default hours 08:00-20:00. The clock sits the day before.
const THU = "2030-01-10";
const FRI = "2030-01-11";
const NOW = new Date("2030-01-09T12:00:00Z");

(async () => {
  // Loaded here, after the load counter above is in place.
  const { check } = await import("./bookingRules");
  const { dayPlan } = await import("./bookingRulesRepo");
  const { findFreeSlots } = await import("./availability");
  const { saveDayLimit, saveDayLimitFromForm } = await import("./dayLimitRepo");
  const { reopenCheck } = await import("@/lib/appointments/lifecycle");
  const { GET } = await import("@/app/api/appointments/free-slots/route");
  const route = async (date: string, duration: number, ids: number[]) => {
    const res = await GET({ nextUrl: new URL(`http://localhost/api/appointments/free-slots?date=${date}&duration=${duration}&therapyIds=${ids.join(",")}`) } as never);
    return (await res.json()) as Body;
  };
  const freeTimes = (body: Body) => body.slots.filter((s) => s.free).map((s) => s.time);
  const { executeTool } = await import("@/lib/assistant/tools");
  const { bookAppointment } = await import("@/lib/appointments/book");
  const ctx = { tenantId: scratch.tid };
  const tool = async (name: string, input: Record<string, unknown>) => JSON.parse((await executeTool(name, input, ctx)).text);

  try {
    await runWithTenant(scratch.tid, async () => {
      setKey("buffer_minutes", 15);
      const [deep, sports, hbot] = db
        .insert(schema.therapies)
        .values([
          { name: "Deep tissue massage", colourHex: "#888888", defaultDurationMinutes: 60, defaultPriceEur: 80 },
          { name: "Sports massage", colourHex: "#888888", defaultDurationMinutes: 60, defaultPriceEur: 80 },
          { name: "HBOT", colourHex: "#888888", defaultDurationMinutes: 60, defaultPriceEur: 95, bufferMinutes: 0 },
        ])
        .returning()
        .all();
      const [client] = db.insert(schema.clients).values({ firstName: "Test", lastName: "Client", phone: "0800 000 000" }).returning().all();
      const book = (therapyIds: number[], date: string, start: string, end: string, status: "scheduled" | "no_show" | "cancelled" = "scheduled") =>
        db.insert(schema.appointments).values({ clientId: client.id, date, startTime: start, endTime: end, status, therapyIds: JSON.stringify(therapyIds), totalPriceEur: 0 }).run();

      // ── Thursdays: no more than 3 massages. Three are booked (one a no-show, which counts); a cancelled one does not.
      saveDayLimit(null, { weekday: 4, date: null, therapyIds: [deep.id, sports.id], maxBookings: 3 });
      book([deep.id], THU, "09:00", "10:00");
      book([sports.id], THU, "11:00", "12:00", "no_show");
      book([deep.id, sports.id], THU, "13:00", "14:00"); // two limited treatments: counts once
      book([deep.id], THU, "16:00", "17:00", "cancelled");

      // Booking screen: no massage time on Thursday is free, each can be overridden; HBOT still free.
      const thuMassage = await route(THU, 60, [deep.id]);
      assert.deepEqual(freeTimes(thuMassage), [], "a full Thursday offers no massage");
      const at15 = thuMassage.slots.find((s) => s.time === "15:00");
      assert.ok(at15 && at15.canOverride, "staff can still book 15:00");
      assert.match(at15.reason ?? "", /Day limit reached: no more than 3 bookings of Deep tissue massage, Sports massage that day\./);
      assert.equal(thuMassage.slots.find((s) => s.time === "09:00")?.canOverride, undefined, "a real clash is not overridable");
      assert.ok(freeTimes(await route(THU, 60, [hbot.id])).includes("15:00"), "HBOT is not limited");
      assert.ok(freeTimes(await route(FRI, 60, [deep.id])).includes("15:00"), "Friday has no limit");

      // The booking check: distinct refusal, accepted with the override.
      const refused = check(dayPlan(THU), { start: "15:00", durationMinutes: 60, therapyIds: [sports.id] });
      assert.equal(refused.ok, false);
      assert.equal(refused.code, "day_limit");
      assert.equal(refused.canOverride, true);
      assert.equal(check(dayPlan(THU), { start: "15:00", durationMinutes: 60, therapyIds: [sports.id], override: true }).ok, true, "staff override");
      const clash = check(dayPlan(THU), { start: "09:00", durationMinutes: 60, therapyIds: [deep.id], override: true });
      assert.equal(clash.ok, false, "the override never books over a clash");
      assert.equal(clash.canOverride, undefined);

      // The booking function behind POST /api/appointments: refused with canOverride, booked with override.
      const first = await bookAppointment({ clientId: client.id, date: THU, startTime: "15:00", durationMinutes: 60, therapyIds: [sports.id], totalPriceEur: 80, paymentMethod: "cash" });
      assert.equal(first.ok, false);
      assert.ok(!first.ok && first.canOverride === true && first.status === 409);
      const anyway = await bookAppointment({ clientId: client.id, date: THU, startTime: "15:00", durationMinutes: 60, therapyIds: [sports.id], totalPriceEur: 80, paymentMethod: "cash", override: true });
      assert.ok(anyway.ok, `Book anyway: ${JSON.stringify(anyway)}`);

      // ── Adonis never overrides.
      const adonis = await tool("create_appointment", { clientName: "Test Client", treatments: ["Deep tissue massage"], usePackage: false, date: THU, startTime: "17:00" });
      assert.match(adonis.error ?? "", /Day limit reached/, JSON.stringify(adonis));

      // Back to three counted. Moving one of them within Thursday is not counted twice.
      db.update(schema.appointments).set({ status: "cancelled" }).where(eq(schema.appointments.id, anyway.ok ? anyway.id : 0)).run();
      const moved = await tool("reschedule_appointment", { clientName: "Test Client", date: THU, startTime: "13:00", newStartTime: "17:00" });
      assert.ok(moved.result, `reschedule within the day: ${JSON.stringify(moved)}`);
      // Moving a massage INTO the full Thursday from Friday is a new one for that day: refused.
      book([deep.id], FRI, "10:00", "11:00");
      const intoThu = await tool("reschedule_appointment", { clientName: "Test Client", date: FRI, startTime: "10:00", newDate: THU, newStartTime: "15:00" });
      assert.match(intoThu.error ?? "", /Day limit reached/, JSON.stringify(intoThu));

      // ── The lead engine: a massage consultation is not offered on the full Thursday.
      setKey("consultation_minutes", 60);
      setKey("consultation_granularity_minutes", 15);
      setKey("consultation_lead_minutes", 0);
      setKey("consultation_horizon_days", 3);
      setKey("consultation_therapy_ids", [deep.id]);
      const search = findFreeSlots({ limit: 1000, now: NOW }).slots;
      assert.ok(!search.some((s) => s.date === THU), "the search skips the full day");
      assert.ok(search.some((s) => s.date === FRI), "Friday is offered");

      const [lead] = db.insert(schema.leads).values({ firstName: "Lead", lastName: "Example", phone: "0800 000 001" }).returning().all();
      const consult = await tool("book_consultation", { leadId: lead.id, date: THU, startTime: "15:00" });
      assert.equal(consult.error, "slot_taken", JSON.stringify(consult));
      assert.match(consult.reason ?? "", /Day limit reached/);

      // ── Reopening a cancelled booking on the full day: the same warning, then Book anyway.
      const [cancelledSports] = db.select().from(schema.appointments).where(eq(schema.appointments.id, anyway.ok ? anyway.id : 0)).all();
      const reopen = reopenCheck(cancelledSports);
      assert.equal(reopen.ok, false);
      assert.ok(!reopen.ok && reopen.canOverride === true, JSON.stringify(reopen));
      assert.match(!reopen.ok ? reopen.error : "", /^It no longer fits: Day limit reached/);
      assert.deepEqual(reopenCheck(cancelledSports, true), { ok: true }, "staff confirmed Book anyway");
      // The cancelled 16:00 massage now clashes with the one moved to 17:00: never overridable.
      const [cancelledDeep] = db.select().from(schema.appointments).where(eq(schema.appointments.startTime, "16:00")).all();
      const clashReopen = reopenCheck(cancelledDeep, true);
      assert.equal(clashReopen.ok, false);
      assert.ok(!clashReopen.ok && clashReopen.canOverride === undefined, JSON.stringify(clashReopen));

      // ── The limits are read once per search, not once per candidate time.
      limitLoads = 0;
      check(dayPlan(THU), { start: "15:00", durationMinutes: 60, therapyIds: [sports.id] });
      assert.equal(limitLoads, 1, "the counter sees one day plan's load");
      limitLoads = 0;
      const screen = await route(THU, 60, [deep.id]);
      assert.ok(screen.slots.length > 20);
      assert.equal(limitLoads, 1, "the booking screen's free times");
      limitLoads = 0;
      findFreeSlots({ limit: 1000, now: NOW });
      assert.equal(limitLoads, 1, "the lead engine search over the whole window");

      // ── The settings save checks the treatments are real and never throws.
      assert.deepEqual(saveDayLimitFromForm({ id: null, weekday: 2, date: null, therapyIds: [deep.id, 99999], maxBookings: 2 }), { ok: false, error: "Pick treatments from the list." });
      assert.deepEqual(saveDayLimitFromForm({ id: 99999, weekday: 2, date: null, therapyIds: [deep.id], maxBookings: 2 }), { ok: false, error: "That limit no longer exists. Reload the page." });
      assert.deepEqual(saveDayLimitFromForm({ id: null, weekday: "", date: null, therapyIds: [deep.id], maxBookings: 2 }), { ok: false, error: "Pick a weekday." });
      const tue = saveDayLimitFromForm({ id: null, weekday: 2, date: null, therapyIds: [deep.id], maxBookings: 2 });
      assert.ok(tue.ok);
      assert.ok(saveDayLimitFromForm({ id: tue.ok ? tue.id : 0, weekday: 2, date: null, therapyIds: [deep.id], maxBookings: 4 }).ok, "an edit");

      // ── A limit on that date replaces the weekly one: 5 massages on this Thursday.
      saveDayLimit(null, { weekday: null, date: THU, therapyIds: [deep.id, sports.id], maxBookings: 5 });
      assert.equal(check(dayPlan(THU), { start: "15:00", durationMinutes: 60, therapyIds: [sports.id] }).ok, true, "the date limit lifts the weekly cap");
      assert.ok(freeTimes(await route(THU, 60, [deep.id])).includes("15:00"));
      assert.ok(findFreeSlots({ limit: 1000, now: NOW }).slots.some((s) => s.date === THU), "and the lead engine offers it again");

      // ── Closing at 20:00: a massage (business 15 minutes) starts by 18:45; HBOT (its own 0) by 19:00.
      const near = check(dayPlan(FRI), { start: "19:00", durationMinutes: 60, therapyIds: [deep.id] });
      assert.equal(near.ok, false);
      assert.equal(near.code, "near_closing");
      assert.equal(near.reason, "Finishes too close to closing: it needs 15 minutes' turnaround before 20:00.");
      assert.equal(check(dayPlan(FRI), { start: "18:45", durationMinutes: 60, therapyIds: [deep.id] }).ok, true);
      assert.equal(check(dayPlan(FRI), { start: "19:00", durationMinutes: 60, therapyIds: [hbot.id] }).ok, true, "HBOT turnaround 0");
      assert.equal(check(dayPlan(FRI), { start: "19:00", durationMinutes: 60, therapyIds: [deep.id], override: true }).ok, true, "staff override");
      const friMassage = await route(FRI, 60, [deep.id]);
      assert.equal(freeTimes(friMassage).at(-1), "18:45", "the screen's last free massage start");
      assert.equal(friMassage.slots.find((s) => s.time === "19:00")?.canOverride, true);
      assert.equal(freeTimes(await route(FRI, 60, [hbot.id])).at(-1), "19:00");
      const friSearch = findFreeSlots({ limit: 1000, now: NOW }).slots.filter((s) => s.date === FRI).map((s) => s.startTime);
      assert.equal(friSearch.at(-1), "18:45", "the lead engine's last start");
      const lateAdonis = await tool("create_appointment", { clientName: "Test Client", treatments: ["Deep tissue massage"], usePackage: false, date: FRI, startTime: "19:00" });
      assert.match(lateAdonis.error ?? "", /too close to closing/, JSON.stringify(lateAdonis));
    });
    console.log("dayLimitsTenant: all checks passed.");
  } finally {
    scratch.cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
