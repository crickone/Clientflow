// Run: npm test -- src/lib/scheduling/slotPatternTenant.test.ts
//
// Per-treatment booking patterns on a scratch tenant, through every place
// that offers or checks a time: the booking screen's free times (GET
// /api/appointments/free-slots), the lead engine search behind Adonis's
// offer_slots (findFreeSlots), Adonis's create_appointment and
// book_consultation, and the hand-typed booking check (checkBookingSlot).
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
import { checkBookingSlot } from "@/lib/schedule";

import { findFreeSlots, offerableSlots } from "./availability";
import { hmToMin } from "./freeSlots";
import { onSlotGrid } from "./slotPattern";

interface Slot { time: string; free: boolean; reason?: string }
interface Body { ok: boolean; stepMinutes: number; slots: Slot[] }

const SLUG = "slot-pattern-test";
fs.rmSync(path.join(process.cwd(), "data", "tenants", SLUG), { recursive: true, force: true });
const scratch = makeScratchTenant(SLUG);

// Mon 2030-01-07 (default hours 08:00-20:00). The clock sits the day before.
const MON = "2030-01-07";
const NOW = new Date("2030-01-06T12:00:00Z");

(async () => {
  const { GET } = await import("@/app/api/appointments/free-slots/route");
  const route = async (duration: number, ids: number[]) => {
    const res = await GET({ nextUrl: new URL(`http://localhost/api/appointments/free-slots?date=${MON}&duration=${duration}&therapyIds=${ids.join(",")}`) } as never);
    return (await res.json()) as Body;
  };
  const freeTimes = (b: Body) => b.slots.filter((s) => s.free).map((s) => s.time);
  const { executeTool } = await import("@/lib/assistant/tools");
  const ctx = { tenantId: scratch.tid };
  const tool = async (name: string, input: Record<string, unknown>) => JSON.parse((await executeTool(name, input, ctx)).text);

  try {
    await runWithTenant(scratch.tid, async () => {
      setKey("buffer_minutes", 15);
      const [infrared, hbot, pemf, massage] = db
        .insert(schema.therapies)
        .values([
          { name: "Infrared", colourHex: "#888888", defaultDurationMinutes: 20, defaultPriceEur: 30, slotIntervalMinutes: 20, slotOffsetMinutes: 10, bufferMinutes: 0 },
          { name: "HBOT", colourHex: "#888888", defaultDurationMinutes: 60, defaultPriceEur: 95, slotIntervalMinutes: 60, slotOffsetMinutes: 0, bufferMinutes: 0 },
          { name: "PEMF", colourHex: "#888888", defaultDurationMinutes: 30, defaultPriceEur: 40, slotIntervalMinutes: 30, slotOffsetMinutes: 15, bufferMinutes: 0 },
          { name: "Deep tissue massage", colourHex: "#888888", defaultDurationMinutes: 60, defaultPriceEur: 80 },
        ])
        .returning()
        .all();
      const [client] = db.insert(schema.clients).values({ firstName: "Test", lastName: "Client", phone: "0800 000 000" }).returning().all();
      const book = (therapyId: number, start: string, end: string) =>
        db.insert(schema.appointments).values({ clientId: client.id, date: MON, startTime: start, endTime: end, status: "scheduled", therapyIds: JSON.stringify([therapyId]), totalPriceEur: 0 }).run();
      // Lunch is blocked; HBOT is booked 10:00-11:00; a massage 15:00-16:00.
      db.insert(schema.blockOuts).values({ type: "one_off", date: MON, startTime: "13:00", endTime: "14:00", reason: "Lunch" }).run();
      book(hbot.id, "10:00", "11:00");
      book(massage.id, "15:00", "16:00");

      // ── Booking screen: Infrared follows its grid, 14:10 after lunch.
      const ir = await route(20, [infrared.id]);
      assert.equal(ir.stepMinutes, 20);
      assert.ok(ir.slots.every((s) => onSlotGrid(hmToMin(s.time), { intervalMinutes: 20, offsetMinutes: 10 })), "every listed start is on the Infrared grid");
      const irFree = freeTimes(ir);
      for (const t of ["09:10", "09:30", "09:50", "10:10", "12:30", "14:10", "14:30"]) assert.ok(irFree.includes(t), `Infrared ${t} is offered`);
      assert.ok(!irFree.includes("12:50") && !irFree.includes("13:10"), "nothing that runs into lunch");

      // HBOT back-to-back around the 10:00 booking (gap 0).
      const hb = freeTimes(await route(60, [hbot.id]));
      assert.ok(hb.includes("09:00") && hb.includes("11:00"), "HBOT 09:00 and 11:00 sit either side of the 10:00 booking");
      assert.ok(!hb.includes("10:00"));
      assert.ok(hb.every((t) => t.endsWith(":00")), "HBOT on the hour");

      // PEMF at :15 and :45.
      const pm = await route(30, [pemf.id]);
      assert.deepEqual(pm.slots.slice(0, 3).map((s) => s.time), ["08:15", "08:45", "09:15"]);

      // Massage unchanged: 15-minute grid, business buffer 15 around its booking.
      const ms = await route(60, [massage.id]);
      assert.equal(ms.stepMinutes, 15);
      assert.equal(ms.slots[0].time, "08:00");
      const msFree = freeTimes(ms);
      assert.ok(!msFree.includes("16:00"), "the business 15 minutes after a massage still holds");
      assert.ok(msFree.includes("16:15"));
      assert.ok(!msFree.includes("13:45") && !msFree.includes("14:00"), "the massage's own 15 minutes clear the next massage");

      // ── Hand-typed staff time off the grid is accepted (an exception), still checked for clashes.
      assert.equal(checkBookingSlot(MON, "09:05", 20, [infrared.id]).ok, true, "staff can book Infrared at 09:05");
      assert.equal(checkBookingSlot(MON, "10:30", 60, [hbot.id]).ok, false, "but not over the booked HBOT");
      assert.equal(checkBookingSlot(MON, "11:00", 60, [hbot.id]).ok, true, "HBOT gap 0: straight after the last one");
      assert.equal(checkBookingSlot(MON, "16:00", 60, [massage.id]).ok, false, "massage keeps the business 15 minutes");

      // ── The lead engine (Adonis offer_slots) follows the consultation treatment's grid.
      setKey("consultation_minutes", 20);
      setKey("consultation_granularity_minutes", 15);
      setKey("consultation_lead_minutes", 0);
      setKey("consultation_horizon_days", 3);
      setKey("consultation_therapy_ids", [infrared.id]);
      const search = findFreeSlots({ limit: 1000, now: NOW }).slots.filter((s) => s.date === MON).map((s) => s.startTime);
      assert.ok(search.length > 0);
      assert.ok(search.every((t) => onSlotGrid(hmToMin(t), { intervalMinutes: 20, offsetMinutes: 10 })), "Adonis offers only Infrared grid times");
      assert.deepEqual(search, irFree, "the lead engine and the booking screen agree");
      const offered = offerableSlots(3, NOW).slots;
      assert.ok(offered.length > 0 && offered.every((s) => onSlotGrid(hmToMin(s.startTime), { intervalMinutes: 20, offsetMinutes: 10 })));
      const offerTool = await tool("offer_slots", { count: 2 });
      assert.ok(Array.isArray(offerTool.slots));

      // ── Adonis create_appointment: off the grid is refused with the nearest free grid times.
      const refused = await tool("create_appointment", { clientName: "Test Client", treatments: ["HBOT"], usePackage: false, date: MON, startTime: "10:30" });
      assert.match(refused.error ?? "", /off this treatment's start times/);
      assert.match(refused.error ?? "", /09:00, 11:00/, "names the nearest free starts on the pattern");
      const booked = await tool("create_appointment", { clientName: "Test Client", treatments: ["HBOT"], usePackage: false, date: MON, startTime: "11:00" });
      assert.ok(booked.result, `Adonis books HBOT on the hour straight after the last one: ${JSON.stringify(booked)}`);
      // A massage has no pattern: any free time is fine.
      const anyTime = await tool("create_appointment", { clientName: "Test Client", treatments: ["Deep tissue massage"], usePackage: false, date: MON, startTime: "08:05" });
      assert.ok(anyTime.result, `massage at 08:05: ${JSON.stringify(anyTime)}`);
      // Moving to an off-grid time is refused too.
      const moved = await tool("reschedule_appointment", { clientName: "Test Client", date: MON, startTime: "11:00", newStartTime: "11:20" });
      assert.match(moved.error ?? "", /off this treatment's start times/);

      // ── Adonis book_consultation keeps to the times offer_slots gives.
      const [lead] = db.insert(schema.leads).values({ firstName: "Lead", lastName: "Example", phone: "0800 000 001" }).returning().all();
      const offGrid = await tool("book_consultation", { leadId: lead.id, date: MON, startTime: "09:05" });
      assert.equal(offGrid.error, "off_pattern");
      assert.match(offGrid.reason ?? "", /Nearest free times that day: 08:50, 09:10\./);
    });
    console.log("slotPatternTenant: all checks passed.");
  } finally {
    scratch.cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
