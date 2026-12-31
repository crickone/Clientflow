// Run: npm test -- src/lib/automations/history.test.ts
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";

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
  const {
    logicalStepIndices,
    matchClientMessageBody,
    normalizePhoneDigits,
    parseAppointmentIdFromLogSubject,
    resolveLogRowMessageIndex,
    resolveQueueRowMessageIndex,
  } = req("./historyModel") as typeof import("./historyModel");
  const { getAutomationHistory, getTriggerHistoryCounts } = req("./history") as typeof import("./history");
  const { withScratchTenant } = req("../adonisMap/testSupport") as typeof import("../adonisMap/testSupport");
  const { db } = req("../db") as typeof import("../db");
  const { runWithTenant } = req("../db/tenant") as typeof import("../db/tenant");
  const schema = req("../db/schema") as typeof import("../db/schema");

  // 1. Pure model checks
  assert.equal(parseAppointmentIdFromLogSubject("24h reminder — Mon 4 Jan at 10:10 (#42)"), 42);
  assert.equal(parseAppointmentIdFromLogSubject("Confirmation — Tue 5 Jan at 09:00 (#7)"), 7);
  assert.equal(parseAppointmentIdFromLogSubject("Welcome to Optimal Health!"), null);

  assert.equal(normalizePhoneDigits("+353 87 123 4567"), "0871234567");
  assert.equal(normalizePhoneDigits("087-123-4567"), "0871234567");

  // logicalStepIndices collapses interest variants at the same delay into one step
  const nurtureMsgs = [
    { channel: "email" as const, subject: "Intro", delayValue: 0, delayUnit: "days" as const, matchInterest: null },
    { channel: "email" as const, subject: "HBOT details", delayValue: 7, delayUnit: "days" as const, matchInterest: "hbot, oxygen" },
    { channel: "email" as const, subject: "Infrared details", delayValue: 7, delayUnit: "days" as const, matchInterest: "infrared, red light" },
    { channel: "email" as const, subject: "General details", delayValue: 7, delayUnit: "days" as const, matchInterest: "other" },
    { channel: "whatsapp" as const, subject: null, delayValue: 14, delayUnit: "days" as const, matchInterest: null },
  ];
  assert.deepEqual(logicalStepIndices(nurtureMsgs), [0, 1, 1, 1, 2]);

  // Legacy queue rows resolve to the right interest variant by subject or lead interest
  assert.equal(
    resolveQueueRowMessageIndex({ step: 1, channel: "email", subject: "Infrared details" }, nurtureMsgs, "HBOT"),
    2,
  );
  assert.equal(
    resolveQueueRowMessageIndex({ step: 1, channel: "email", subject: "Custom" }, nurtureMsgs, "Interested in HBOT"),
    1,
  );
  assert.equal(
    resolveQueueRowMessageIndex({ step: 1, channel: "email", subject: "Custom" }, nurtureMsgs, "Sports massage"),
    3,
  );
  assert.equal(
    resolveQueueRowMessageIndex({ step: 2, channel: "whatsapp", subject: null }, nurtureMsgs, null),
    4,
  );
  // Explicit messagePosition always wins
  assert.equal(
    resolveQueueRowMessageIndex({ messagePosition: 2, step: 1, channel: "email", subject: "Anything" }, nurtureMsgs, null),
    2,
  );

  // Legacy appointment reminder log rows distinguish Message 1 (24h) vs Message 2 (2h)
  assert.equal(
    resolveLogRowMessageIndex("appointment_reminder", { triggerName: "Appointment reminder (24h)", channel: "whatsapp", subject: "24h reminder — Mon 4 Jan at 10:10 (#12)" }, []),
    0,
  );
  assert.equal(
    resolveLogRowMessageIndex("appointment_reminder", { triggerName: "Appointment reminder (2h)", channel: "whatsapp", subject: "2h reminder — Mon 4 Jan at 10:10 (#12)" }, []),
    1,
  );

  assert.equal(
    matchClientMessageBody(1_000_000, [
      { sentAtMs: 500_000, content: "old" },
      { sentAtMs: 998_500, content: "Hi Aoife, reminder tomorrow" },
    ]),
    "Hi Aoife, reminder tomorrow",
  );

  // 2. End-to-end tenant DB verification across appointment_reminder & lead flow
  await withScratchTenant(`auto-history-${Date.now()}`, async (tenantId) => {
    runWithTenant(tenantId, () => {
      const therapy = db
        .insert(schema.therapies)
        .values({ name: "Infrared Therapy", defaultDurationMinutes: 30, defaultPriceEur: 50, colourHex: "#c9a24c", isActive: true })
        .returning()
        .get();
      const client = db
        .insert(schema.clients)
        .values({ firstName: "Aine", lastName: "Davies", phone: "+353871112222", email: "aine@example.com" })
        .returning()
        .get();
      const appt = db
        .insert(schema.appointments)
        .values({
          clientId: client.id,
          date: "2027-01-04",
          startTime: "10:10",
          endTime: "10:40",
          therapyIds: JSON.stringify([therapy.id]),
          status: "confirmed",
          totalPriceEur: 50,
        })
        .returning()
        .get();

      const t1 = Date.parse("2027-01-03T10:10:00Z");
      const t2 = Date.parse("2027-01-04T08:10:00Z");

      // Legacy 24h reminder row (messagePosition & body null, body recoverable from client_messages)
      db.insert(schema.clientMessages)
        .values({
          clientId: client.id,
          direction: "outbound",
          channel: "whatsapp",
          content: "Hi Aine, just a reminder about your Infrared Therapy appointment tomorrow at 10:10.",
          status: "sent",
          sentAt: new Date(t1 - 1500),
          createdAt: new Date(t1 - 1500),
        })
        .run();

      db.insert(schema.automationLog)
        .values([
          {
            triggerKey: "appointment_reminder",
            triggerName: "Appointment reminder (24h)",
            channel: "whatsapp",
            subject: `24h reminder — Mon 4 Jan at 10:10 (#${appt.id})`,
            sentTo: "+353871112222",
            status: "sent",
            sentAt: new Date(t1),
          },
          {
            triggerKey: "appointment_reminder",
            triggerName: "Appointment reminder (2h)",
            channel: "whatsapp",
            subject: `2h reminder — Mon 4 Jan at 10:10 (#${appt.id})`,
            sentTo: "+353871112222",
            status: "sent",
            messagePosition: 1,
            body: "Hi Aine, see you soon for your Infrared Therapy today at 10:10.",
            clientId: client.id,
            sentAt: new Date(t2),
          },
        ])
        .run();

      const counts = getTriggerHistoryCounts("appointment_reminder");
      assert.equal(counts.total, 2);
      assert.equal(counts.byMessage[0], 1);
      assert.equal(counts.byMessage[1], 1);

      const msg1 = getAutomationHistory("appointment_reminder", { messageIndex: 0 })!;
      assert.equal(msg1.entries.length, 1);
      assert.equal(msg1.entries[0]!.recipientName, "Aine Davies");
      assert.equal(msg1.entries[0]!.recipientHref, `/clients/${client.id}`);
      assert.equal(msg1.entries[0]!.body, "Hi Aine, just a reminder about your Infrared Therapy appointment tomorrow at 10:10.");
      assert.ok(msg1.entries[0]!.meta?.includes("Infrared Therapy"));

      const msg2 = getAutomationHistory("appointment_reminder", { messageIndex: 1 })!;
      assert.equal(msg2.entries.length, 1);
      assert.equal(msg2.entries[0]!.body, "Hi Aine, see you soon for your Infrared Therapy today at 10:10.");

      // Lead flow queue history (Message 1 vs Message 2)
      const lead = db
        .insert(schema.leads)
        .values({ firstName: "Sean", lastName: "Walsh", phone: "+353861119999", email: "sean@example.com", status: "new" })
        .returning()
        .get();
      const run = db
        .insert(schema.leadFlowRuns)
        .values({ leadId: lead.id, triggerKey: "new_lead", status: "active", startedAt: new Date(t1) })
        .returning()
        .get();
      db.insert(schema.automationQueue)
        .values([
          {
            triggerKey: "new_lead",
            leadId: lead.id,
            runId: run.id,
            kind: "message",
            step: 0,
            messagePosition: 0,
            channel: "whatsapp",
            body: "Hi Sean, thanks for getting in touch!",
            sendTo: "+353861119999",
            dueAt: new Date(t1),
            sentAt: new Date(t1 + 5000),
            status: "sent",
          },
          {
            triggerKey: "new_lead",
            leadId: lead.id,
            runId: run.id,
            kind: "message",
            step: 1,
            messagePosition: 1,
            channel: "email",
            subject: "Your enquiry",
            body: "Hi Sean, following up by email.",
            sendTo: "sean@example.com",
            dueAt: new Date(t2),
            status: "queued",
          },
        ])
        .run();

      const leadAll = getAutomationHistory("new_lead")!;
      assert.equal(leadAll.summary.total, 2);
      assert.equal(leadAll.summary.sent, 1);
      assert.equal(leadAll.summary.queued, 1);

      const leadMsg1 = getAutomationHistory("new_lead", { messageIndex: 0 })!;
      assert.equal(leadMsg1.entries.length, 1);
      assert.equal(leadMsg1.entries[0]!.recipientName, "Sean Walsh");
      assert.equal(leadMsg1.entries[0]!.runHref, `/automations/new_lead/runs/${run.id}`);

      const leadMsg2 = getAutomationHistory("new_lead", { messageIndex: 1 })!;
      assert.equal(leadMsg2.entries.length, 1);
      assert.equal(leadMsg2.entries[0]!.status, "queued");
    });
  });

  console.log("history.test.ts: all checks passed");
})();
