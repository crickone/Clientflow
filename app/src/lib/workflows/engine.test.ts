// Run: npm test -- src/lib/workflows/engine.test.ts
import "../leadFlows/testing/stubs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const requireLocal = createRequire(import.meta.url);

(async () => {
  const h = requireLocal("../leadFlows/testing/harness") as typeof import("../leadFlows/testing/harness");
  const { runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const { db, schema } = requireLocal("../db") as typeof import("../db");
  const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
  const { upsertLead } = requireLocal("../leads") as typeof import("../leads");
  const { createWorkflow, listWorkflowRuns } = requireLocal("./store") as typeof import("./store");
  const { emitWorkflowEvent } = requireLocal("./events") as typeof import("./events");
  const { dispatchDueWorkflowRuns, dryRunWorkflow, stopWorkflowRunsForContact } = requireLocal("./engine") as typeof import("./engine");
  const { validateOutboundWebhookUrl } = requireLocal("./webhook") as typeof import("./webhook");
  const { listTasksForTenant } = requireLocal("../tasks/store") as typeof import("../tasks/store");
  const { setFlowTransportForTests } = requireLocal("../leadFlows/transport") as typeof import("../leadFlows/transport");

  const s = h.makeScratchTenant("wf-engine-test");
  const sentEmails: { to: string; subject: string; text: string }[] = [];
  const sentWhatsApps: { leadId: number; text: string }[] = [];

  try {
    setFlowTransportForTests({
      whatsAppConnected: () => true,
      sendWhatsAppToLead: async (leadId, text) => {
        sentWhatsApps.push({ leadId, text });
        return { providerMessageId: `wa_${sentWhatsApps.length}` };
      },
      sendWhatsAppToNumber: async () => ({ providerMessageId: "wa_staff" }),
      sendEmail: async (_tenantId, msg) => {
        const to = Array.isArray(msg.to) ? msg.to.join(",") : msg.to;
        sentEmails.push({ to, subject: msg.subject, text: msg.text ?? "" });
        return { ok: true, id: `em_${sentEmails.length}` };
      },
    });

    await runWithTenant(s.tid, async () => {
      const WED_10 = Date.parse("2030-01-16T10:00:00Z"); // inside 9-21 window
      const clock = h.fakeClock(WED_10);

      // 1. SSRF guard rejects private / localhost / metadata URLs
      assert.equal((await validateOutboundWebhookUrl("http://127.0.0.1:3000/hook")).ok, false, "blocks loopback");
      assert.equal((await validateOutboundWebhookUrl("https://169.254.169.254/latest/meta-data")).ok, false, "blocks metadata IP");
      assert.equal((await validateOutboundWebhookUrl("https://10.0.0.5/internal")).ok, false, "blocks RFC1918");
      assert.equal((await validateOutboundWebhookUrl("https://localhost/api")).ok, false, "blocks localhost");

      // 2. Create branching workflow with delay, WhatsApp, email, tag, task & move_lead_stage
      const wf = createWorkflow({
        name: "Lead welcome flow",
        status: "active",
        triggerType: "lead.created",
        triggerConfig: { source: "website" },
        settings: { stopOnReply: true, stopOnBooked: true, stopOnPurchased: true, stopOnLost: true, stopOnNoShow: false, reentryPolicy: "restart", respectSendingHours: true },
        steps: [
          { id: "s_tag", type: "add_tag", config: { tag: "new-enquiry" } },
          {
            id: "s_branch",
            type: "branch",
            config: {
              match: "all",
              conditions: [{ id: "c1", field: "has_phone", operator: "is_true" }],
              yesSteps: [
                { id: "s_wa", type: "send_whatsapp", config: { message: "Hi {{first_name}} via WhatsApp!" } },
              ],
              noSteps: [
                { id: "s_em", type: "send_email", config: { subject: "Hi {{first_name}}", body: "Hello by email!" } },
              ],
            },
          },
          { id: "s_task", type: "create_task", config: { title: "Call {{full_name}}", priority: "high", dueInDays: 1 } },
          { id: "s_wait", type: "delay", config: { mode: "after", value: 2, unit: "hours", respectSendingHours: false } },
          { id: "s_em2", type: "send_email", config: { subject: "Follow-up {{first_name}}", body: "2h check-in" } },
          { id: "s_move", type: "move_lead_stage", config: { stageRef: "key:nurture" } },
        ],
      });

      // Trigger with a website lead WITH phone -> takes Yes branch, creates task, pauses on 2h delay
      const { lead } = upsertLead({
        source: "website",
        firstName: "Niamh",
        lastName: "Walsh",
        email: "niamh@example.com",
        phone: "+353871112222",
      });

      // Let async emitWorkflowEvent inside upsertLead settle or trigger explicitly via emitWorkflowEvent
      // Wait 50ms for the fire-and-forget void emitWorkflowEvent from upsertLead
      await new Promise((r) => setTimeout(r, 80));

      assert.equal(sentWhatsApps.length, 1, "sent immediate WhatsApp on Yes branch");
      assert.equal(sentWhatsApps[0].text, "Hi Niamh via WhatsApp!");
      assert.equal(sentEmails.length, 0, "did not send email yet (waiting on 2h delay)");

      const tasks = listTasksForTenant(s.tid);
      assert.ok(tasks.some((t) => t.title === "Call Niamh Walsh" && t.priority === "high"), "created high-priority task");

      const runs1 = listWorkflowRuns(wf.id);
      assert.equal(runs1.length, 1);
      assert.equal(runs1[0].status, "waiting", "run is waiting at 2h delay");
      assert.equal(runs1[0].currentStepId, "s_em2", "will resume at s_em2");

      // Advance clock by 2h + 1m and dispatch due runs
      const LATER = WED_10 + 2 * 3_600_000 + 60_000;
      clock.set(LATER);
      const resumed = await dispatchDueWorkflowRuns(s.tid, LATER);
      assert.equal(resumed, 1, "ticker resumed 1 waiting workflow run");
      assert.equal(sentEmails.length, 1, "sent delayed follow-up email");
      assert.equal(sentEmails[0].subject, "Follow-up Niamh");

      const runsAfter = listWorkflowRuns(wf.id);
      assert.equal(runsAfter[0].status, "finished", "run finished after delay + move");
      const movedLead = db.select({ stageId: schema.leads.stageId }).from(schema.leads).where(eq(schema.leads.id, lead.id)).get();
      const nurtureStage = db.select({ id: schema.pipelineStages.id }).from(schema.pipelineStages).where(eq(schema.pipelineStages.systemKey, "nurture")).get();
      assert.equal(movedLead?.stageId, nurtureStage?.id, "lead moved to Long-term nurture stage");

      // 3. Test stop-on-reply cancels waiting runs
      const { lead: lead2 } = upsertLead({
        source: "website",
        firstName: "Ciaran",
        email: "ciaran@example.com",
      });
      await new Promise((r) => setTimeout(r, 80));
      // lead2 has NO phone -> took No branch (immediate email), now waiting on 2h delay
      assert.equal(sentEmails.length, 2, "email-only lead took No branch");
      const stopped = stopWorkflowRunsForContact({ leadId: lead2.id }, "stopOnReply", "Contact replied");
      assert.equal(stopped, 1, "stopOnReply cancelled waiting run");

      // 4. Test dry run produces trace with zero side effects
      const beforeEmails = sentEmails.length;
      const dry = await dryRunWorkflow(wf, { leadId: lead.id });
      assert.ok(dry.trace.length >= 4, "dry run traced full path");
      assert.equal(sentEmails.length, beforeEmails, "dry run sent zero real emails");

      // 5. Test inbound webhook -> create_or_update_lead
      const whWf = createWorkflow({
        name: "Zapier hook",
        status: "active",
        triggerType: "webhook.received",
        steps: [
          {
            id: "wh_1",
            type: "create_or_update_lead",
            config: {
              firstName: "{{webhook.first_name}}",
              lastName: "{{webhook.last_name}}",
              email: "{{webhook.email}}",
              phone: "{{webhook.phone}}",
              source: "zapier",
            },
          },
          { id: "wh_2", type: "send_email", config: { subject: "Welcome {{first_name}}", body: "Got your Zapier form!" } },
        ],
      });
      const whRuns = await emitWorkflowEvent({
        type: "webhook.received",
        workflowId: whWf.id,
        context: {
          webhook: { first_name: "Maeve", last_name: "Byrne", email: "maeve@example.com", phone: "+353879998888" },
        },
        now: LATER,
      });
      assert.equal(whRuns.length, 1, "webhook workflow ran");
      assert.ok(sentEmails.some((e) => e.to === "maeve@example.com" && e.subject === "Welcome Maeve"), "downstream step used created lead");
    });

    console.log("workflows/engine: ok");
  } finally {
    setFlowTransportForTests(undefined);
    s.cleanup();
  }
})();
