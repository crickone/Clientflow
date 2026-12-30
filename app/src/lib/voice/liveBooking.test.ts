// Run: npm test -- src/lib/voice/liveBooking.test.ts
//
// Seam tests for deepened Voice booking (lib/voice/liveBooking.ts) +
// Member class booking trial path (lib/clientapp/memberBooking.ts):
//   1. 1:1 phone booking books as pay-at-clinic ("unpaid") with ZERO phantom
//      rows in `payments`, fires confirmation, links a Same-person calling
//      lead, and advances that lead to `booked`.
//   2. Household Same-person guard: when a partner/spouse calls on the lead's
//      phone with a different first name, they get their own client record and
//      the original lead is NOT overwritten or linked to them.
//   3. Missing/unmatched treatment returns the clinic's real active treatment
//      list instead of misreporting "slot no longer available".
//   4. Runtime schedulingMode guard refuses class tools on `appointments` mode
//      and 1:1 appointment tools on `timetable` mode, while permitting both on
//      `hybrid`.
//   5. Trial class booking routes through Member class booking: blocks
//      `private` sessions (even by explicit session_id), blocks past/cutoff
//      and full sessions without creating orphan clients, allows non-member
//      callers into open classes, fires `notifyClassBooked`, enforces Same
//      person before linking `ctx.leadId`, and advances matched leads.
import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import { createRequire } from "node:module";
import path from "node:path";

const classNotifs: Array<{ sessionId: number; clientId: number; key: string }> = [];
const apptConfirms: number[] = [];

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/cache") return { revalidatePath: () => {}, revalidateTag: () => {} };
  if (request === "@/lib/notifications/notify") {
    const real = realLoad.call(this, request, ...rest) as Record<string, unknown>;
    return {
      ...real,
      notifyClassBooked: (sessionId: number, clientId: number, key: string) => {
        classNotifs.push({ sessionId, clientId, key });
        return 1;
      },
    };
  }
  if (request === "@/lib/appointments/notifications") {
    const real = realLoad.call(this, request, ...rest) as Record<string, unknown>;
    return {
      ...real,
      sendAppointmentConfirmation: async (apptId: number) => {
        apptConfirms.push(apptId);
        return { ok: true };
      },
    };
  }
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { getTenantDbById, runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const schema = requireLocal("../db/schema") as typeof import("../db/schema");
  const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
  const { executeGeminiVoiceTool } = requireLocal("./liveBooking") as typeof import("./liveBooking");
  const { saveAutonomyPolicy } = requireLocal("../adonis/autonomyStore") as typeof import("../adonis/autonomyStore");
  const { DEFAULT_AUTONOMY_POLICY } = requireLocal("../adonis/autonomyPolicy") as typeof import("../adonis/autonomyPolicy");
  const { saveGymBookingRules } = requireLocal("../timetableRules") as typeof import("../timetableRules");
  const { DEFAULT_GYM_BOOKING_RULES } = requireLocal("../timetableRulesModel") as typeof import("../timetableRulesModel");
  const { currentStageRecord } = requireLocal("../pipeline/stage") as typeof import("../pipeline/stage");
  const { setSchedulingMode } = requireLocal("../settings") as typeof import("../settings");
  const { dublinToMs } = requireLocal("../remindersModel") as typeof import("../remindersModel");

  const slug = "voice-live-booking-test";
  const scratchDir = path.join(process.cwd(), "data", "tenants", slug);
  fs.rmSync(scratchDir, { recursive: true, force: true });
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const tid = (
    controlSqlite
      .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
      .get(slug, "Voice Live Booking Test", `tenants/${slug}/${slug}.db`) as { id: number }
  ).id;

  const setSetting = (tdb: ReturnType<typeof getTenantDbById>, key: string, value: string) => {
    tdb
      .insert(schema.settings)
      .values({ key, value })
      .onConflictDoUpdate({ target: schema.settings.key, set: { value } })
      .run();
  };

  try {
    const tdb = getTenantDbById(tid);
    const futureDate = "2027-06-15"; // Tuesday
    const nowMs = dublinToMs("2027-06-14", "12:00");

    // Seed tenant defaults: full autonomy for voice_booking, standard opening hours,
    // one active therapy, and default gym booking rules.
    await runWithTenant(tid, async () => {
      saveAutonomyPolicy({
        ...DEFAULT_AUTONOMY_POLICY,
        tiers: {
          ...DEFAULT_AUTONOMY_POLICY.tiers,
          voice_booking: "autopilot",
        },
        minConfidence: 0.7,
      });
      setSchedulingMode("appointments");
      setSetting(
        tdb,
        "opening_hours",
        JSON.stringify([
          { dow: 0, open: "09:00", close: "17:00", closed: true },
          { dow: 1, open: "08:00", close: "20:00", closed: false },
          { dow: 2, open: "08:00", close: "20:00", closed: false },
          { dow: 3, open: "08:00", close: "20:00", closed: false },
          { dow: 4, open: "08:00", close: "20:00", closed: false },
          { dow: 5, open: "08:00", close: "20:00", closed: false },
          { dow: 6, open: "09:00", close: "16:00", closed: false },
        ]),
      );
      saveGymBookingRules({
        ...DEFAULT_GYM_BOOKING_RULES,
        bookingWindowEnabled: true,
        bookingWindowDays: 30,
        bookingCutoffEnabled: true,
        defaultBookingCutoffMinutes: 60,
      });

      tdb
        .insert(schema.therapies)
        .values({
          name: "Hyperbaric Oxygen",
          colourHex: "#5E6B4E",
          defaultDurationMinutes: 60,
          defaultPriceEur: 80,
          isActive: true,
        })
        .run();
    });

    // ── 1. Runtime schedulingMode guard on appointments-only tenant ─────────
    const blockedClassCheck = await executeGeminiVoiceTool(
      { tenantId: tid, callId: 1, callSid: "CA1", leadId: null, callerPhone: "+353871110001", nowMs },
      "check_class_availability",
      { date: futureDate },
    );
    assert.equal(blockedClassCheck.ok, false);
    assert.equal(blockedClassCheck.data?.disallowed, true);
    assert.ok(blockedClassCheck.spoken.includes("1:1 appointments"));

    const blockedClassBook = await executeGeminiVoiceTool(
      { tenantId: tid, callId: 1, callSid: "CA1", leadId: null, callerPhone: "+353871110001", nowMs },
      "book_class_trial",
      { date: futureDate, start_time: "09:00", first_name: "Aoife" },
    );
    assert.equal(blockedClassBook.ok, false);
    assert.equal(blockedClassBook.data?.disallowed, true);

    // ── 2. Unmatched therapy name lists real treatments cleanly ─────────────
    const missingTherapyRes = await executeGeminiVoiceTool(
      { tenantId: tid, callId: 2, callSid: "CA2", leadId: null, callerPhone: "+353871110002", nowMs },
      "book_appointment",
      { date: futureDate, start_time: "10:00", therapy_name: "Cryo Tank", first_name: "Niamh" },
    );
    assert.equal(missingTherapyRes.ok, false);
    assert.equal(missingTherapyRes.data?.missingTherapy, true);
    assert.ok(missingTherapyRes.spoken.includes("Hyperbaric Oxygen"));
    assert.ok(!missingTherapyRes.spoken.includes("slot is no longer available"));

    // ── 3. Unpaid 1:1 booking: zero phantom card revenue + Same-person lead link ─
    const johnLeadId = await runWithTenant(tid, () => {
      const [lead] = tdb
        .insert(schema.leads)
        .values({
          firstName: "John",
          lastName: "Murphy",
          phone: "+353871234567",
          email: "john@example.com",
          source: "voice",
          status: "new",
        })
        .returning({ id: schema.leads.id })
        .all();
      return lead.id;
    });

    // 3a. Household guard: wife Sarah calls on John's phone number -> must NOT link John's lead!
    const sarahRes = await executeGeminiVoiceTool(
      { tenantId: tid, callId: 3, callSid: "CA3", leadId: johnLeadId, callerPhone: "+353871234567", nowMs },
      "book_appointment",
      {
        date: futureDate,
        start_time: "10:00",
        therapy_name: "Hyperbaric Oxygen",
        first_name: "Sarah",
        last_name: "Murphy",
        phone: "+353871234567",
      },
    );
    assert.equal(sarahRes.ok, true, `Sarah booking failed: ${sarahRes.spoken}`);
    assert.equal(sarahRes.data?.paymentMethod, "unpaid");

    await runWithTenant(tid, () => {
      const paymentsRows = tdb.select().from(schema.payments).all();
      assert.equal(paymentsRows.length, 0, "Phone booking MUST NOT write phantom card revenue into payments!");

      const johnLeadAfterSarah = tdb
        .select()
        .from(schema.leads)
        .where(eq(schema.leads.id, johnLeadId))
        .get()!;
      assert.equal(
        johnLeadAfterSarah.clientId,
        null,
        "Household member Sarah must NOT claim or overwrite John's lead record",
      );

      const sarahClient = tdb
        .select()
        .from(schema.clients)
        .where(eq(schema.clients.id, Number(sarahRes.data?.clientId)))
        .get()!;
      assert.equal(sarahClient.firstName, "Sarah");
    });

    // 3b. Now John himself books -> links John's lead atomically, advances stage to booked, still 0 payments!
    const johnRes = await executeGeminiVoiceTool(
      { tenantId: tid, callId: 4, callSid: "CA4", leadId: johnLeadId, callerPhone: "+353871234567", nowMs },
      "book_appointment",
      {
        date: futureDate,
        start_time: "11:00",
        therapy_name: "Hyperbaric Oxygen",
        first_name: "John",
        last_name: "Murphy",
        phone: "+353871234567",
      },
    );
    assert.equal(johnRes.ok, true, `John booking failed: ${johnRes.spoken}`);
    assert.ok(apptConfirms.length >= 2, "Appointment confirmation should fire for phone bookings");

    await runWithTenant(tid, () => {
      const paymentsRows = tdb.select().from(schema.payments).all();
      assert.equal(paymentsRows.length, 0, "Still ZERO phantom payments after second unpaid phone booking");

      const johnLeadAfter = tdb.select().from(schema.leads).where(eq(schema.leads.id, johnLeadId)).get()!;
      assert.equal(johnLeadAfter.clientId, Number(johnRes.data?.clientId));
      const stage = currentStageRecord(johnLeadId);
      assert.equal(stage?.role, "booked", "Matched lead should advance to booked stage");
    });

    // ── 4. Switch tenant to timetable-only mode ─────────────────────────────
    await runWithTenant(tid, () => {
      setSchedulingMode("timetable");
    });

    const blockedApptInGym = await executeGeminiVoiceTool(
      { tenantId: tid, callId: 5, callSid: "CA5", leadId: null, callerPhone: "+353871110005", nowMs },
      "book_appointment",
      { date: futureDate, start_time: "14:00", therapy_name: "Hyperbaric Oxygen", first_name: "Mark" },
    );
    assert.equal(blockedApptInGym.ok, false);
    assert.equal(blockedApptInGym.data?.disallowed, true);
    assert.ok(blockedApptInGym.spoken.includes("group classes"));

    // Seed 4 classes on futureDate:
    //  - openClass (18:00, capacity 2, visibility "public")
    //  - privateClass (19:00, capacity 5, visibility "private")
    //  - fullClass (17:00, capacity 1, already filled)
    //  - pastClass (2027-06-14 09:00, before nowMs)
    const seeded = await runWithTenant(tid, () => {
      const [fillerClient] = tdb
        .insert(schema.clients)
        .values({ firstName: "Filler", lastName: "Member", phone: "+353879990000" })
        .returning({ id: schema.clients.id })
        .all();

      const [openSession] = tdb
        .insert(schema.classSessions)
        .values({
          name: "Studio 60 Strength",
          date: futureDate,
          startTime: "18:00",
          endTime: "19:00",
          capacity: 2,
          visibility: "public",
          status: "scheduled",
          requiresCredit: true,
        })
        .returning({ id: schema.classSessions.id })
        .all();

      const [privateSession] = tdb
        .insert(schema.classSessions)
        .values({
          name: "Private Rehab 1:1",
          date: futureDate,
          startTime: "19:00",
          endTime: "20:00",
          capacity: 5,
          visibility: "private",
          status: "scheduled",
          requiresCredit: true,
        })
        .returning({ id: schema.classSessions.id })
        .all();

      const [fullSession] = tdb
        .insert(schema.classSessions)
        .values({
          name: "Full Bootcamp",
          date: futureDate,
          startTime: "17:00",
          endTime: "18:00",
          capacity: 1,
          visibility: "public",
          status: "scheduled",
          requiresCredit: true,
        })
        .returning({ id: schema.classSessions.id })
        .all();

      tdb
        .insert(schema.sessionBookings)
        .values({ sessionId: fullSession.id, clientId: fillerClient.id, status: "booked" })
        .run();

      const [pastSession] = tdb
        .insert(schema.classSessions)
        .values({
          name: "Morning Mobility",
          date: "2027-06-14",
          startTime: "09:00",
          endTime: "10:00",
          capacity: 8,
          visibility: "public",
          status: "scheduled",
          requiresCredit: true,
        })
        .returning({ id: schema.classSessions.id })
        .all();

      const [gymLead] = tdb
        .insert(schema.leads)
        .values({
          firstName: "Mary",
          lastName: "Walsh",
          phone: "+353872223334",
          source: "voice",
          status: "new",
        })
        .returning({ id: schema.leads.id })
        .all();

      return { openSession, privateSession, fullSession, pastSession, gymLead };
    });

    // ── 5a. check_class_availability returns ONLY open, visible, non-full, non-past classes ─
    const availRes = await executeGeminiVoiceTool(
      { tenantId: tid, callId: 6, callSid: "CA6", leadId: null, callerPhone: "+353872223334", nowMs },
      "check_class_availability",
      { date: futureDate },
    );
    assert.equal(availRes.ok, true);
    const listedClasses = availRes.data?.classes as Array<{ sessionId: number; name: string }>;
    assert.equal(listedClasses.length, 1);
    assert.equal(listedClasses[0].sessionId, seeded.openSession.id);

    // ── 5b. book_class_trial blocks private session even by explicit session_id (no orphan client) ─
    const clientCountBeforeRefusals = await runWithTenant(tid, () => tdb.select().from(schema.clients).all().length);

    const privAttempt = await executeGeminiVoiceTool(
      { tenantId: tid, callId: 7, callSid: "CA7", leadId: null, callerPhone: "+353875551111", nowMs },
      "book_class_trial",
      { session_id: seeded.privateSession.id, first_name: "Sneaky", phone: "+353875551111" },
    );
    assert.equal(privAttempt.ok, false);
    assert.equal(privAttempt.data?.code, "not_found");

    // ── 5c. book_class_trial blocks past session and full session without creating orphan clients ─
    const pastAttempt = await executeGeminiVoiceTool(
      { tenantId: tid, callId: 8, callSid: "CA8", leadId: null, callerPhone: "+353875552222", nowMs },
      "book_class_trial",
      { session_id: seeded.pastSession.id, first_name: "Late", phone: "+353875552222" },
    );
    assert.equal(pastAttempt.ok, false);
    assert.equal(pastAttempt.data?.code, "past");

    const fullAttempt = await executeGeminiVoiceTool(
      { tenantId: tid, callId: 9, callSid: "CA9", leadId: null, callerPhone: "+353875553333", nowMs },
      "book_class_trial",
      { session_id: seeded.fullSession.id, first_name: "Crowded", phone: "+353875553333" },
    );
    assert.equal(fullAttempt.ok, false);
    assert.equal(fullAttempt.data?.code, "full");

    const clientCountAfterRefusals = await runWithTenant(tid, () => tdb.select().from(schema.clients).all().length);
    assert.equal(
      clientCountAfterRefusals,
      clientCountBeforeRefusals,
      "Refused class bookings must NOT create orphan client rows",
    );

    // ── 5d. Household guard on class booking: husband Pat calls on Mary's lead phone ─
    const patAttempt = await executeGeminiVoiceTool(
      { tenantId: tid, callId: 10, callSid: "CA10", leadId: seeded.gymLead.id, callerPhone: "+353872223334", nowMs },
      "book_class_trial",
      { session_id: seeded.openSession.id, first_name: "Pat", last_name: "Walsh", phone: "+353872223334" },
    );
    assert.equal(patAttempt.ok, true, `Pat trial booking failed: ${patAttempt.spoken}`);
    assert.equal(classNotifs.length, 1, "notifyClassBooked must fire for fresh phone trial bookings");

    await runWithTenant(tid, () => {
      const maryLead = tdb.select().from(schema.leads).where(eq(schema.leads.id, seeded.gymLead.id)).get()!;
      assert.equal(maryLead.clientId, null, "Husband Pat must NOT link onto Mary's lead record");
    });

    // ── 5e. Now Mary herself books the last spot (credit-exempt trial!) -> links lead & advances to booked ─
    const maryAttempt = await executeGeminiVoiceTool(
      { tenantId: tid, callId: 11, callSid: "CA11", leadId: seeded.gymLead.id, callerPhone: "+353872223334", nowMs },
      "book_class_trial",
      { date: futureDate, start_time: "18:00", class_name: "Studio 60", first_name: "Mary", last_name: "Walsh" },
    );
    assert.equal(maryAttempt.ok, true, `Mary trial booking failed: ${maryAttempt.spoken}`);
    assert.equal(classNotifs.length, 2, "notifyClassBooked must fire for Mary's booking too");

    await runWithTenant(tid, () => {
      const maryLead = tdb.select().from(schema.leads).where(eq(schema.leads.id, seeded.gymLead.id)).get()!;
      assert.equal(maryLead.clientId, Number(maryAttempt.data?.clientId));
      const stage = currentStageRecord(seeded.gymLead.id);
      assert.equal(stage?.role, "booked", "Matched gym lead should advance to booked stage");
    });

    // ── 6. Hybrid mode allows BOTH 1:1 appointments and class checks ────────
    await runWithTenant(tid, () => {
      setSchedulingMode("hybrid");
    });
    const hybridApptCheck = await executeGeminiVoiceTool(
      { tenantId: tid, callId: 12, callSid: "CA12", leadId: null, callerPhone: "+353872223339", nowMs },
      "check_availability",
      { date: futureDate },
    );
    assert.equal(hybridApptCheck.ok, true);
    const hybridClassCheck = await executeGeminiVoiceTool(
      { tenantId: tid, callId: 12, callSid: "CA12", leadId: null, callerPhone: "+353872223339", nowMs },
      "check_class_availability",
      { date: futureDate },
    );
    assert.equal(hybridClassCheck.ok, true);

    console.log("liveBooking.test.ts: all seam checks passed.");
  } finally {
    controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
    fs.rmSync(scratchDir, { recursive: true, force: true });
  }
})();
