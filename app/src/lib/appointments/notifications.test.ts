// Run: npm test -- src/lib/appointments/notifications.test.ts
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";
import { eq } from "drizzle-orm";
import type { AppointmentNotificationTransport } from "./notifications";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/cache") return { revalidatePath: () => {} };
  return realLoad.call(this, request, ...rest);
};
const req = createRequire(import.meta.url);

(async () => {
  const { withScratchTenant } = req("../adonisMap/testSupport") as typeof import("../adonisMap/testSupport");
  const { db } = req("../db") as typeof import("../db");
  const { runWithTenant } = req("../db/tenant") as typeof import("../db/tenant");
  const schema = req("../db/schema") as typeof import("../db/schema");
  const {
    dispatchAppointmentReminders,
    sendAppointmentConfirmation,
  } = req("./notifications") as typeof import("./notifications");

  await withScratchTenant(`appt-notify-${Date.now()}`, async (tenantId) => {
    await runWithTenant(tenantId, async () => {
      const sentWa: Array<{ clientId: number; phone: string; text: string }> = [];
      const sentEmail: Array<{ to: string; subject: string; text: string }> = [];
      let failWhatsApp = false;

      const transport: AppointmentNotificationTransport = {
        async sendWhatsApp(args) {
          if (failWhatsApp) throw new Error("Whapi offline");
          sentWa.push(args);
        },
        async sendEmail(args) {
          sentEmail.push({ to: args.to, subject: args.subject, text: args.text });
          return { ok: true };
        },
      };

      const therapy = db
        .insert(schema.therapies)
        .values({ name: "HBOT", defaultDurationMinutes: 60, defaultPriceEur: 80, colourHex: "#3b82f6", isActive: true })
        .returning()
        .get();
      const client = db
        .insert(schema.clients)
        .values({ firstName: "Declan", lastName: "Bourke", phone: "+353871234567", email: "declan@example.com" })
        .returning()
        .get();

      // Explicitly disable both triggers first -> nothing sends
      db.insert(schema.automationTriggers)
        .values([
          { key: "appointment_confirmed", enabled: false, updatedAt: new Date() },
          { key: "appointment_reminder", enabled: false, updatedAt: new Date() },
        ])
        .onConflictDoUpdate({ target: schema.automationTriggers.key, set: { enabled: false } })
        .run();

      const appt = db
        .insert(schema.appointments)
        .values({
          clientId: client.id,
          therapyIds: JSON.stringify([therapy.id]),
          date: "2026-12-20",
          startTime: "14:00",
          endTime: "15:00",
          status: "scheduled",
          totalPriceEur: 80,
        })
        .returning()
        .get();

      // Add a €30 deposit payment (so deposit line should show €30 paid / €50 remaining)
      db.insert(schema.payments)
        .values({
          clientId: client.id,
          appointmentId: appt.id,
          amountEur: 30,
          paymentMethod: "card",
          notes: "Deposit",
        })
        .run();

      // Now = 2026-12-18 14:00 UTC (48h before appointment)
      const now48h = Date.parse("2026-12-18T14:00:00Z");

      assert.equal(await sendAppointmentConfirmation(appt.id, { nowMs: now48h, transport }), false, "disabled trigger skips send");
      assert.equal(sentWa.length, 0);

      // Enable triggers
      db.update(schema.automationTriggers)
        .set({ enabled: true })
        .where(eq(schema.automationTriggers.key, "appointment_confirmed"))
        .run();
      db.update(schema.automationTriggers)
        .set({ enabled: true })
        .where(eq(schema.automationTriggers.key, "appointment_reminder"))
        .run();

      // 1. Confirmation goes via WhatsApp with deposit balance line + deduplicates on repeat call
      assert.equal(await sendAppointmentConfirmation(appt.id, { nowMs: now48h, transport }), true);
      assert.equal(sentWa.length, 1);
      assert.ok(sentWa[0].text.includes("HBOT"), "includes treatment name");
      assert.ok(sentWa[0].text.includes("€30") && sentWa[0].text.includes("€50"), "includes deposit balance line");
      assert.equal(await sendAppointmentConfirmation(appt.id, { nowMs: now48h, transport }), false, "duplicate confirmation deduplicated");
      assert.equal(sentWa.length, 1);

      // 2. Reschedule with WhatsApp failing -> falls back to Email and prefixes Updated booking
      failWhatsApp = true;
      db.update(schema.appointments)
        .set({ date: "2026-12-21", startTime: "15:00", endTime: "16:00" })
        .where(eq(schema.appointments.id, appt.id))
        .run();
      assert.equal(await sendAppointmentConfirmation(appt.id, { rescheduled: true, nowMs: now48h, transport }), true);
      assert.equal(sentEmail.length, 1, "falls back to email when WhatsApp fails");
      assert.equal(sentEmail[0].to, "declan@example.com");
      assert.ok(
        sentEmail[0].text.toLowerCase().includes("updated booking") || sentEmail[0].text.toLowerCase().includes("rescheduled"),
        "reschedule message indicates update",
      );

      // 3. Past appointment is skipped
      const afterAppt = Date.parse("2026-12-22T10:00:00Z");
      assert.equal(await sendAppointmentConfirmation(appt.id, { nowMs: afterAppt, transport }), false, "past appointment skipped");

      // 4. 24h reminder fires in 24h window, deduplicates, then 2h reminder fires in 2h window
      failWhatsApp = false;
      const now24h = Date.parse("2026-12-20T15:00:00Z"); // exactly 24h before 2026-12-21 15:00
      assert.equal(await dispatchAppointmentReminders(tenantId, now24h, { transport }), 1, "24h reminder dispatched");
      assert.equal(await dispatchAppointmentReminders(tenantId, now24h, { transport }), 0, "24h reminder deduplicated");

      const now2h = Date.parse("2026-12-21T13:00:00Z"); // exactly 2h before 2026-12-21 15:00
      assert.equal(await dispatchAppointmentReminders(tenantId, now2h, { transport }), 1, "24h reminder dispatched");
      assert.equal(await dispatchAppointmentReminders(tenantId, now2h, { transport }), 0, "2h reminder deduplicated");
      assert.equal(sentWa.length, 3, "1 confirm + 1 24h + 1 2h via WhatsApp");

      // 5. Walk-in booking with exact full name & blank phone/email reuses the
      //    existing client record instead of creating an empty ghost duplicate.
      const { bookAppointment } = req("./book") as typeof import("./book");
      const walkInRes = await bookAppointment({
        walkIn: { firstName: "Declan", lastName: "Bourke", phone: "", email: "" },
        date: "2026-12-28",
        startTime: "10:00",
        durationMinutes: 60,
        therapyIds: [therapy.id],
        totalPriceEur: 80,
        paymentMethod: "unpaid",
      });
      assert.equal(walkInRes.ok, true, "walk-in booking succeeds");
      if (walkInRes.ok) {
        assert.equal(walkInRes.clientId, client.id, "reused existing Declan Bourke profile instead of creating empty duplicate");
        assert.equal(walkInRes.createdClient, false, "did not create duplicate client row");
      }
    });
  });

  console.log("appointments/notifications.test.ts: all assertions passed");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
