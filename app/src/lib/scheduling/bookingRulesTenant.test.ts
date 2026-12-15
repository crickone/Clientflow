// Run: npm test -- src/lib/scheduling/bookingRulesTenant.test.ts
//
// The Booking rules on a scratch tenant: the day plan loaded from a real
// diary (./bookingRulesRepo), offer and check agreeing over a seeded week,
// the block-out rule as staff and the lead engine meet it, and the start grid
// per caller: enforced for Adonis, consultation booking and the booking
// screen's list, not for staff typing a time by hand.
import Module from "node:module";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "@/lib/api/guard") return { guard: async () => null };
  return realLoad.call(this, request, ...rest);
};

import "@/lib/leadFlows/testing/stubs";

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { runWithTenant } from "@/lib/db/tenant";
import { db } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { makeScratchTenant } from "@/lib/leadFlows/testing/harness";
import { setKey } from "@/lib/settings";
import { bookAppointment } from "@/lib/appointments/book";
import { reopenCheck } from "@/lib/appointments/lifecycle";

import { findFreeSlots } from "./availability";
import { bookConsultation } from "./bookConsultation";
import { check, offer } from "./bookingRules";
import { dayPlan, dayPlans } from "./bookingRulesRepo";
import { hmToMin } from "./clock";
import { saveDayLimit } from "./dayLimitRepo";
import { onSlotGrid } from "./slotPattern";

interface Slot { time: string; free: boolean; reason?: string; canOverride?: boolean; code?: string }
interface Body { ok: boolean; closed: boolean; stepMinutes: number; slots: Slot[] }

const SLUG = "booking-rules-test";
fs.rmSync(path.join(process.cwd(), "data", "tenants", SLUG), { recursive: true, force: true });
const scratch = makeScratchTenant(SLUG);

// Mon 2030-01-07 to Sun 2030-01-13 (default hours: weekdays 08:00-20:00,
// Saturday 09:00-16:00, Sunday closed). The clock sits the day before.
const WEEK = ["2030-01-07", "2030-01-08", "2030-01-09", "2030-01-10", "2030-01-11", "2030-01-12", "2030-01-13"];
const [MON, TUE, WED, THU] = WEEK;
const NOW = new Date("2030-01-06T12:00:00Z");
const INFRARED_GRID = { intervalMinutes: 20, offsetMinutes: 10 };

(async () => {
  const { GET } = await import("@/app/api/appointments/free-slots/route");
  const route = async (date: string, duration: number, ids: number[]) => {
    const res = await GET({ nextUrl: new URL(`http://localhost/api/appointments/free-slots?date=${date}&duration=${duration}&therapyIds=${ids.join(",")}`) } as never);
    return (await res.json()) as Body;
  };
  const { executeTool } = await import("@/lib/assistant/tools");
  const ctx = { tenantId: scratch.tid };
  const tool = async (name: string, input: Record<string, unknown>) => JSON.parse((await executeTool(name, input, ctx)).text);

  try {
    await runWithTenant(scratch.tid, async () => {
      setKey("buffer_minutes", 15);
      const [infrared, hbot, massage, sports] = db
        .insert(schema.therapies)
        .values([
          { name: "Infrared", colourHex: "#888888", defaultDurationMinutes: 20, defaultPriceEur: 30, slotIntervalMinutes: 20, slotOffsetMinutes: 10, bufferMinutes: 0, staffing: "setup" },
          { name: "HBOT", colourHex: "#888888", defaultDurationMinutes: 60, defaultPriceEur: 95, slotIntervalMinutes: 60, slotOffsetMinutes: 0, bufferMinutes: 0, staffing: "setup" },
          { name: "Deep tissue massage", colourHex: "#888888", defaultDurationMinutes: 60, defaultPriceEur: 80 },
          { name: "Sports massage", colourHex: "#888888", defaultDurationMinutes: 45, defaultPriceEur: 70 },
        ])
        .returning()
        .all();
      const [client] = db.insert(schema.clients).values({ firstName: "Test", lastName: "Client", phone: "0800 000 000" }).returning().all();
      const book = (therapyIds: number[], date: string, start: string, end: string, status: "scheduled" | "cancelled" = "scheduled") =>
        db.insert(schema.appointments).values({ clientId: client.id, date, startTime: start, endTime: end, status, therapyIds: JSON.stringify(therapyIds), totalPriceEur: 0 }).returning().all()[0];

      // A diary with something of everything across the week.
      db.insert(schema.blockOuts).values([
        { type: "one_off", date: MON, startTime: "13:00", endTime: "14:00", reason: "Lunch" },
        { type: "recurring", daysOfWeek: "3,5", startTime: "12:00", endTime: "12:30", reason: "Team meeting" },
        { type: "one_off", date: THU, endDate: THU, startTime: "08:00", endTime: "20:00", reason: "Training day" },
      ]).run();
      book([hbot.id], MON, "10:00", "11:00");
      book([massage.id], MON, "15:00", "16:00");
      book([infrared.id], TUE, "09:30", "09:50");
      book([massage.id, sports.id], TUE, "11:00", "12:00");
      book([massage.id], WED, "09:00", "10:00");
      book([massage.id], WED, "16:00", "17:00", "cancelled");
      book([sports.id], "2030-01-12", "10:00", "10:45");
      saveDayLimit(null, { weekday: 3, date: null, therapyIds: [massage.id, sports.id], maxBookings: 2 });
      book([sports.id], WED, "14:00", "14:45");

      // ── Property: over the whole week, offer and check agree on the loaded plans.
      const plans = dayPlans(WEEK);
      assert.deepEqual(plans.map((p) => p.date), WEEK);
      assert.equal(plans[6].hours, null, "Sunday is closed");
      // Plans are frozen: the rules cache per plan, so nothing may change one.
      const monPlan = plans[0];
      assert.ok(Object.isFrozen(monPlan) && Object.isFrozen(monPlan.bookings) && Object.isFrozen(monPlan.bookings[0]) && Object.isFrozen(monPlan.blockOuts));
      assert.ok(Object.isFrozen(monPlan.hours) && Object.isFrozen(monPlan.treatments.get(hbot.id)) && Object.isFrozen(monPlan.treatments.get(hbot.id)!.uses));
      assert.throws(() => (monPlan.bookings as unknown as unknown[]).push({}), TypeError);
      let free = 0;
      let refused = 0;
      for (const plan of plans) {
        for (const [ids, duration] of [[[infrared.id], 20], [[hbot.id], 60], [[massage.id], 60], [[sports.id], 45], [[massage.id, infrared.id], 80], [[], 30]] as [number[], number][]) {
          for (const t of offer(plan, { therapyIds: ids, durationMinutes: duration }).times) {
            const verdict = check(plan, { start: t.time, durationMinutes: duration, therapyIds: ids, enforceGrid: true });
            if (t.free) {
              free++;
              assert.deepEqual(verdict, { ok: true }, `${plan.date} ${t.time} offered free, refused by check`);
            } else {
              refused++;
              assert.ok(t.reason && t.code, `${plan.date} ${t.time} refused without a reason`);
              assert.ok(!verdict.ok && verdict.reason === t.reason);
              const anyway = check(plan, { start: t.time, durationMinutes: duration, therapyIds: ids, override: true });
              assert.equal(anyway.ok, t.canOverride === true, `${plan.date} ${t.time}: Book anyway only past a soft rule`);
            }
          }
        }
      }
      assert.ok(free > 200 && refused > 100, `the week exercises both sides (${free} free, ${refused} refused)`);

      // The booking screen's list is the same offer.
      for (const date of [MON, TUE, WED]) {
        const body = await route(date, 60, [massage.id]);
        const day = offer(dayPlan(date), { therapyIds: [massage.id], durationMinutes: 60 });
        assert.deepEqual(body.slots.map((s) => [s.time, s.free, s.reason ?? null]), day.times.map((t) => [t.time, t.free, t.reason ?? null]));
      }
      assert.equal((await route(THU, 60, [massage.id])).closed, true, "a block-out over the whole day closes it");
      assert.deepEqual((await route(THU, 60, [massage.id])).slots, []);

      // ── The block-out rule: the session is hard, the turnaround before it is soft.
      // A massage keeps the business 15 minutes. Staff typing 12:00 for a 60-minute
      // massage on Monday: the session ends at 13:00, its turnaround runs into lunch.
      const soft = { ok: false, reason: "Too close to Lunch: it needs 15 minutes' turnaround before 13:00.", code: "turnaround_into_blockout", canOverride: true };
      assert.deepEqual(check(dayPlan(MON), { start: "12:00", durationMinutes: 60, therapyIds: [massage.id] }), soft);
      assert.deepEqual(check(dayPlan(MON), { start: "12:00", durationMinutes: 60, therapyIds: [massage.id], override: true }), { ok: true }, "Book anyway");
      assert.deepEqual(check(dayPlan(MON), { start: "12:30", durationMinutes: 60, therapyIds: [massage.id], override: true }), { ok: false, code: "blocked", reason: "Blocked: Lunch" }, "the session in lunch: never");
      const firstTry = await bookAppointment({ clientId: client.id, date: MON, startTime: "12:00", durationMinutes: 60, therapyIds: [massage.id], totalPriceEur: 80, paymentMethod: "cash" });
      assert.ok(!firstTry.ok && firstTry.canOverride === true && firstTry.status === 409, JSON.stringify(firstTry));
      // Adonis never overrides.
      const adonisSoft = await tool("create_appointment", { clientName: "Test Client", treatments: ["Deep tissue massage"], usePackage: false, date: MON, startTime: "12:00" });
      assert.equal(adonisSoft.error, `Cannot book ${MON} at 12:00: Too close to Lunch: it needs 15 minutes' turnaround before 13:00.`);
      assert.equal(check(dayPlan(MON), { start: "11:45", durationMinutes: 60, therapyIds: [massage.id] }).ok, true, "turnaround done by 13:00");
      assert.equal(check(dayPlan(MON), { start: "12:00", durationMinutes: 60, therapyIds: [hbot.id] }).ok, true, "HBOT keeps no gap: it runs right up to lunch");
      assert.equal(check(dayPlan(MON), { start: "14:00", durationMinutes: 45, therapyIds: [sports.id] }).ok, true, "the minute lunch ends");
      const monMassage = (await route(MON, 60, [massage.id])).slots;
      assert.deepEqual(
        monMassage.find((s) => s.time === "12:00"),
        { time: "12:00", free: false, reason: soft.reason, canOverride: true, code: "turnaround_into_blockout" },
        "the booking screen marks it as it marks the closing zone",
      );
      assert.deepEqual(monMassage.find((s) => s.time === "12:30"), { time: "12:30", free: false, reason: "Blocked: Lunch" });
      // The lead engine: a 45-minute sports-massage consultation is offered at 14:00, the minute lunch ends.
      setKey("consultation_minutes", 45);
      setKey("consultation_granularity_minutes", 15);
      setKey("consultation_lead_minutes", 0);
      setKey("consultation_horizon_days", 6);
      setKey("consultation_therapy_ids", [sports.id]);
      const monSearch = findFreeSlots({ limit: 1000, now: NOW }).slots.filter((s) => s.date === MON).map((s) => s.startTime);
      assert.ok(monSearch.includes("14:00"), "offered the minute lunch ends");
      assert.ok(!monSearch.includes("12:15") && monSearch.includes("12:00"), "12:00-12:45 + 15 ends by 13:00; 12:15 does not");
      assert.deepEqual(monSearch, (await route(MON, 45, [sports.id])).slots.filter((s) => s.free).map((s) => s.time), "the lead engine and the booking screen agree");

      // The lead engine's window: in date order, never Sunday, the training day or
      // Wednesday (its massage limit of 2 is full), at most maxPerDay a day.
      const window = findFreeSlots({ limit: 1000, now: NOW }).slots;
      assert.deepEqual([...new Set(window.map((s) => s.date))], [MON, TUE, "2030-01-11", "2030-01-12"]);
      const spread = findFreeSlots({ limit: 7, maxPerDay: 2, now: NOW }).slots;
      assert.deepEqual(spread.map((s) => s.date), [MON, MON, TUE, TUE, "2030-01-11", "2030-01-11", "2030-01-12"]);
      assert.equal(spread[0].endTime, "08:45", "the end is the start plus the consultation length");

      // ── The start grid, per caller.
      // Staff typing a time by hand (POST /api/appointments): off the grid is an exception they may book.
      const staffBooked = await bookAppointment({ clientId: client.id, date: TUE, startTime: "14:05", durationMinutes: 20, therapyIds: [infrared.id], totalPriceEur: 30, paymentMethod: "cash" });
      assert.ok(staffBooked.ok, `staff book Infrared at 14:05: ${JSON.stringify(staffBooked)}`);
      // The same function with the grid enforced (Adonis's create_appointment).
      const gridded = await bookAppointment({ clientId: client.id, date: TUE, startTime: "15:05", durationMinutes: 20, therapyIds: [infrared.id], totalPriceEur: 30, paymentMethod: "cash", enforceGrid: true });
      assert.ok(!gridded.ok && gridded.status === 409 && gridded.canOverride === undefined, JSON.stringify(gridded));
      assert.equal(!gridded.ok && gridded.error, "15:05 is off this treatment's start times (every 20 minutes from :10). Nearest free times that day: 14:50, 15:10.");
      // Adonis moving that off-grid booking to another day keeps its time: not held to the grid.
      const movedDay = await tool("reschedule_appointment", { clientName: "Test Client", date: TUE, startTime: "14:05", newDate: "2030-01-11" });
      assert.ok(movedDay.result, `moving the day only: ${JSON.stringify(movedDay)}`);
      // Changing the start time is.
      const movedTime = await tool("reschedule_appointment", { clientName: "Test Client", date: "2030-01-11", startTime: "14:05", newStartTime: "14:15" });
      assert.match(movedTime.error ?? "", /^Cannot move it to 2030-01-11 at 14:15: 14:15 is off this treatment's start times/);
      // Reopening a booking is staff's, not held to the grid.
      const offGridCancelled = book([infrared.id], "2030-01-11", "16:05", "16:25", "cancelled");
      assert.deepEqual(reopenCheck(offGridCancelled), { ok: true });

      // Consultation booking keeps to the grid itself.
      setKey("consultation_minutes", 20);
      setKey("consultation_therapy_ids", [infrared.id]);
      const [lead] = db.insert(schema.leads).values({ firstName: "Lead", lastName: "Example", phone: "0800 000 001" }).returning().all();
      const offPattern = bookConsultation({ leadId: lead.id, date: "2030-01-11", startTime: "09:05" });
      assert.deepEqual(offPattern, {
        ok: false,
        error: "off_pattern",
        reason: "09:05 is off this treatment's start times (every 20 minutes from :10). Nearest free times that day: 08:50, 09:10.",
      });
      assert.equal(db.select().from(schema.leads).all().find((l) => l.id === lead.id)?.clientId, null, "nothing converted on a refusal");
      const onPattern = bookConsultation({ leadId: lead.id, date: "2030-01-11", startTime: "09:10" });
      assert.ok(onPattern.ok, JSON.stringify(onPattern));

      // The booking screen's list only ever holds grid starts.
      const ir = await route(MON, 20, [infrared.id]);
      assert.equal(ir.stepMinutes, 20);
      assert.ok(ir.slots.length > 0 && ir.slots.every((s) => onSlotGrid(hmToMin(s.time), INFRARED_GRID)));

      // Scoped block-out persisted in block_outs: blocks HBOT all day Tuesday without closing Massage or Infrared.
      db.insert(schema.blockOuts)
        .values({
          type: "one_off",
          date: TUE,
          endDate: TUE,
          startTime: "00:00",
          endTime: "23:59",
          reason: "Chamber maintenance",
          therapyIds: JSON.stringify([hbot.id]),
        })
        .run();
      assert.equal((await route(TUE, 60, [hbot.id])).closed, true, "HBOT is closed on Tuesday");
      assert.equal((await route(TUE, 60, [massage.id])).closed, false, "Massage stays open on Tuesday");
      assert.ok((await route(TUE, 60, [massage.id])).slots.some((s) => s.free), "Massage has free slots on Tuesday");
      assert.deepEqual(
        check(dayPlan(TUE), { start: "10:00", durationMinutes: 60, therapyIds: [hbot.id] }),
        { ok: false, code: "blocked", reason: "Blocked: Chamber maintenance" },
      );
      assert.equal(check(dayPlan(TUE), { start: "14:00", durationMinutes: 60, therapyIds: [massage.id] }).ok, true);
    });
    console.log("bookingRulesTenant: all checks passed.");
  } finally {
    scratch.cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
