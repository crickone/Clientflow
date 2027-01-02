// Run: npm test -- src/lib/workflows/lifecycle.seam.test.ts
//
// Behavioral tests at the deepened `Automation lifecycle` seam covering all 5 live bug fixes:
//  1. getLeadAutomationStatus sees active visual workflow_runs + upcoming projected steps
//  2. listLeadAutomationMessages & leadActivity include workflow-sent messages
//  3. stopAutomations stops BOTH workflow_runs and legacy lead_flow_runs synchronously
//  4. Automatic WhatsApp-to-Email fallback on sync undeliverable AND late async webhook
//     (including 1-step "finished" transactional client workflows!) + provider_message_id storage
//  5. Delivery adapter routes client WhatsApp explicitly without sniffing isWhatsAppConfigured()
import "../leadFlows/testing/stubs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const requireLocal = createRequire(import.meta.url);

const h = requireLocal("../leadFlows/testing/harness") as typeof import("../leadFlows/testing/harness");
const { getTenantDbById, runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
const schema = requireLocal("../db/schema") as typeof import("../db/schema");
const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
const { createWorkflow } = requireLocal("./store") as typeof import("./store");
const {
  createMemoryDelivery,
  emitAutomationEvent,
  gateAppointmentNotification,
  getLeadAutomationStatus,
  listLeadAutomationMessages,
  stopAutomations,
  tickAutomations,
  withAutomationPorts,
} = requireLocal("./index") as typeof import("./index");
const { currentStageRecord } = requireLocal("../pipeline") as typeof import("../pipeline");
const { leadActivity } = requireLocal("../leadActivity") as typeof import("../leadActivity");

let passed = 0;
const ok = (cond: boolean, label: string) => {
  assert.ok(cond, label);
  passed++;
};

(async () => {
  const s = h.makeScratchTenant("automation-lifecycle-seam-test");
  try {
    const conn = getTenantDbById(s.tid);
    const WED_10 = Date.UTC(2030, 0, 16, 10, 0, 0);
    let now = WED_10;
    const delivery = createMemoryDelivery({ whatsAppConnected: true });

    await runWithTenant(s.tid, () =>
      withAutomationPorts({ delivery: delivery.adapter, clock: () => now }, async () => {
        // Create an active 2-step lead workflow (WA -> Wait 2 days -> WA)
        const leadWf = createWorkflow({
          name: "New Enquiry Chase",
          status: "active",
          triggerType: "lead.created",
          triggerConfig: { source: "website_or_facebook" },
          steps: [
            {
              id: "step_wa_1",
              type: "send_whatsapp",
              config: { message: "Hi {{first_name}}, step 1 on WhatsApp!", respectSendingHours: false },
            },
            {
              id: "step_delay",
              type: "delay",
              config: { mode: "after", value: 2, unit: "days", respectSendingHours: false },
            },
            {
              id: "step_wa_2",
              type: "send_whatsapp",
              config: { message: "Hi {{first_name}}, step 2 follow-up!", respectSendingHours: false },
            },
          ],
        });

        const lead = conn
          .insert(schema.leads)
          .values({
            source: "website",
            firstName: "Aoife",
            email: "aoife@example.com",
            phone: "+353871112222",
            inboxOnly: false,
          })
          .returning()
          .get();

        // Trigger lead.created -> step 1 sends WA, run waits on step_wa_2
        const runIds = await emitAutomationEvent({
          type: "lead.created",
          leadId: lead.id,
          source: "website",
          isEnquiry: true,
          now,
        });
        ok(runIds.length === 1, "active workflow started 1 run");
        ok(delivery.whatsApps.length === 1, "step 1 sent WhatsApp via delivery adapter");
        ok(delivery.whatsApps[0]!.recipient.kind === "lead", "WhatsApp recipient typed as lead");
        const provId = delivery.whatsApps[0]!.providerMessageId;
        ok(Boolean(provId), "providerMessageId returned");

        // Bug #4a: provider_message_id persisted on workflow_step_logs
        const stepLog = conn
          .select()
          .from(schema.workflowStepLogs)
          .where(eq(schema.workflowStepLogs.providerMessageId, provId))
          .get();
        ok(Boolean(stepLog && stepLog.stepId === "step_wa_1"), "provider_message_id stored on workflow_step_logs");

        // Bug #1: Lead Detail status sees active workflow + projected next step
        const status1 = getLeadAutomationStatus(lead.id);
        ok(status1.flow === "New Enquiry Chase", `Bug #1 fixed: Lead Detail shows "${status1.flow}"`);
        ok(status1.next.length === 1 && status1.next[0]!.channel === "whatsapp", "next upcoming step projected as whatsapp");

        // Bug #2: listLeadAutomationMessages & leadActivity include workflow-sent messages
        const msgs = listLeadAutomationMessages(lead.id);
        ok(msgs.length === 1 && msgs[0]!.channel === "whatsapp", "Bug #2 fixed: workflow send in listLeadAutomationMessages");
        const activity = leadActivity(lead);
        ok(activity.events.some((e) => e.kind === "flow_message" && e.detail?.includes("step 1")), "leadActivity surfaces workflow-sent message");

        // Bug #4b: Async delivery failure webhook moves lead to undelivered, sends fallback Email,
        // and flips remaining WhatsApp steps to Email!
        await emitAutomationEvent({ type: "whatsapp.delivery_failed", providerMessageId: provId }, { tenantId: s.tid });
        ok(delivery.emails.length === 1 && delivery.emails[0]!.to === "aoife@example.com", "async failure webhook sent fallback email");
        ok(currentStageRecord(lead.id)?.systemKey === "undelivered", "lead moved to Message undelivered on first WA failure");
        const statusAfterFail = getLeadAutomationStatus(lead.id);
        ok(statusAfterFail.next[0]?.channel === "email", "projected next step switched from whatsapp to email");

        // Repeating the same webhook must be idempotent (zero duplicate fallback emails)
        await emitAutomationEvent({ type: "whatsapp.delivery_failed", providerMessageId: provId }, { tenantId: s.tid });
        ok(delivery.emails.length === 1, "repeat failure webhook is idempotent");

        // Advance clock 2 days + tick -> step 2 automatically sends via Email (never WhatsApp)
        now += 2 * 86_400_000 + 60_000;
        await tickAutomations(s.tid, { now });
        ok(delivery.whatsApps.length === 1, "step 2 did NOT attempt WhatsApp after undeliverable flip");
        ok(delivery.emails.length === 2 && delivery.emails[1]!.text.includes("step 2"), "step 2 routed automatically to Email");

        // Bug #4c + Bug #5: 1-step transactional CLIENT workflow ("finished" before webhook arrives)
        // routes explicitly via { kind: "client" } (zero isWhatsAppConfigured sniffing!) and falls back on late webhook
        const confirmWf = createWorkflow({
          name: "Booking Confirmation",
          status: "active",
          triggerType: "appointment.booked",
          steps: [
            {
              id: "step_confirm",
              type: "send_whatsapp",
              config: { message: "Hi {{first_name}}, your appointment is confirmed!", respectSendingHours: false },
            },
          ],
        });
        conn
          .update(schema.workflows)
          .set({ legacyTriggerKey: "appointment_confirmed" })
          .where(eq(schema.workflows.id, confirmWf.id))
          .run();

        // Appointment notifications gate respects workflow ownership
        const confirmGate = gateAppointmentNotification({ kind: "confirmation" });
        ok(confirmGate.allowLegacy === false, "Appointment notifications gated cleanly through Automation lifecycle");

        const client = conn
          .insert(schema.clients)
          .values({ firstName: "Sean", lastName: "Client", email: "sean@example.com", phone: "+353879998888" })
          .returning()
          .get();

        await emitAutomationEvent({
          type: "appointment.booked",
          clientId: client.id,
          entityKey: "appointment:999",
          now,
        });
        const clientWa = delivery.whatsApps.find((w) => w.recipient.kind === "client" && w.recipient.clientId === client.id);
        ok(Boolean(clientWa), "Bug #5 fixed: client WhatsApp dispatched explicitly through adapter without isWhatsAppConfigured sniffing");

        // Even though the 1-step run is already "finished", a late WhatsApp failed webhook STILL emails Sean!
        await emitAutomationEvent(
          { type: "whatsapp.delivery_failed", providerMessageId: clientWa!.providerMessageId },
          { tenantId: s.tid },
        );
        ok(
          delivery.emails.some((e) => e.to === "sean@example.com" && e.text.includes("confirmed")),
          "Bug #4c fixed: late webhook triggers fallback Email on finished 1-step transactional client workflow",
        );

        // Bug #3: stopAutomations synchronously stops BOTH workflow_runs and legacy lead_flow_runs
        const lead2 = conn
          .insert(schema.leads)
          .values({ source: "website", firstName: "Niamh", email: "niamh@example.com", phone: "+353874445555", inboxOnly: false })
          .returning()
          .get();
        await emitAutomationEvent({ type: "lead.created", leadId: lead2.id, source: "website", isEnquiry: true, now });
        conn
          .insert(schema.leadFlowRuns)
          .values({ leadId: lead2.id, triggerKey: "campaign_signup", status: "active", startedAt: new Date(now) })
          .run();
        const stopped = stopAutomations({ kind: "contact", leadId: lead2.id, scope: "all" }, "Do not contact");
        ok(stopped.stoppedWorkflowRuns >= 1 && stopped.stoppedLegacyRuns >= 1, "Bug #3 fixed: stopAutomations stops both engines synchronously");
        ok(getLeadAutomationStatus(lead2.id).flow === null, "lead2 has no active flows after unified stop");

        // Sync undeliverable failure falls back immediately to Email
        const lead3 = conn
          .insert(schema.leads)
          .values({ source: "website", firstName: "Ciara", email: "ciara@example.com", phone: "+353870009999", inboxOnly: false })
          .returning()
          .get();
        delivery.failNextWhatsApp("WhatsApp send failed (400): Number is not registered on WhatsApp", { undeliverable: true });
        await emitAutomationEvent({ type: "lead.created", leadId: lead3.id, source: "website", isEnquiry: true, now });
        ok(
          delivery.emails.some((e) => e.to === "ciara@example.com" && e.text.includes("step 1")),
          "sync undeliverable WhatsApp immediately falls back to Email",
        );
        ok(currentStageRecord(lead3.id)?.systemKey === "undelivered", "sync undeliverable moves lead to Message undelivered");
      }),
    );

    console.log(`lifecycle.seam.test.ts: ${passed} checks passed.`);
  } finally {
    s.cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
