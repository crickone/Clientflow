// Run: npm test -- src/lib/workflows/engine.test.ts
import "../leadFlows/testing/stubs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const requireLocal = createRequire(import.meta.url);

(async () => {
  const h = requireLocal("../leadFlows/testing/harness") as typeof import("../leadFlows/testing/harness");
  const { runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const { db, schema } = requireLocal("../db") as typeof import("../db");
  const { controlDb } = requireLocal("../db/control") as typeof import("../db/control");
  const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
  const { upsertLead } = requireLocal("../leads") as typeof import("../leads");
  const { getEntityCustomFields } = requireLocal("../customFields/store") as typeof import("../customFields/store");
  const { getClientMessages } = requireLocal("../clientMessages") as typeof import("../clientMessages");
  const {
    createWorkflow,
    listWorkflowRuns,
    listWorkflowRunsPaged,
    listWorkflows,
    updateWorkflow,
  } = requireLocal("./store") as typeof import("./store");
  const { emitWorkflowEvent } = requireLocal("./events") as typeof import("./events");
  const {
    dispatchDueWorkflowRuns,
    dryRunWorkflow,
    retryWorkflowRun,
    stopAllRunsForWorkflow,
    stopLeadSequenceWorkflowRuns,
    stopWorkflowRunsByEntityKey,
    stopWorkflowRunsForContact,
  } = requireLocal("./engine") as typeof import("./engine");
  const { isPrivateOrBlockedIp, signWebhookBody, validateOutboundWebhookUrl } = requireLocal("./webhook") as typeof import("./webhook");
  const { listTasksForTenant } = requireLocal("../tasks/store") as typeof import("../tasks/store");
  const { setFlowTransportForTests } = requireLocal("../leadFlows/transport") as typeof import("../leadFlows/transport");

  const s = h.makeScratchTenant("wf-engine-test");
  const sentEmails: { to: string; subject: string; text: string }[] = [];
  const sentWhatsApps: { leadId?: number; phone?: string; text: string }[] = [];
  let failNextEmail = false;

  try {
    setFlowTransportForTests({
      whatsAppConnected: () => true,
      sendWhatsAppToLead: async (leadId, text) => {
        sentWhatsApps.push({ leadId, text });
        return { providerMessageId: `wa_${sentWhatsApps.length}` };
      },
      sendWhatsAppToNumber: async (phone, text) => {
        sentWhatsApps.push({ phone, text });
        return { providerMessageId: `wa_num_${sentWhatsApps.length}` };
      },
      sendEmail: async (_tenantId, msg) => {
        if (failNextEmail) {
          failNextEmail = false;
          return { ok: false, error: "Simulated SMTP 503" };
        }
        const to = Array.isArray(msg.to) ? msg.to.join(",") : msg.to;
        sentEmails.push({ to, subject: msg.subject, text: msg.text ?? "" });
        return { ok: true, id: `em_${sentEmails.length}` };
      },
    });

    await runWithTenant(s.tid, async () => {
      const WED_10 = Date.parse("2030-01-16T10:00:00Z"); // inside 9-21 window (Dublin UTC in Jan)
      const clock = h.fakeClock(WED_10);

      // 1. Hardened SSRF guard (IPv4, expanded IPv6, NAT64, brackets, multicast, CGNAT, IETF ranges)
      assert.equal((await validateOutboundWebhookUrl("http://127.0.0.1:3000/hook")).ok, false, "blocks loopback");
      assert.equal((await validateOutboundWebhookUrl("https://169.254.169.254/latest/meta-data")).ok, false, "blocks metadata IP");
      assert.equal((await validateOutboundWebhookUrl("https://10.0.0.5/internal")).ok, false, "blocks RFC1918");
      assert.equal((await validateOutboundWebhookUrl("https://localhost/api")).ok, false, "blocks localhost");
      assert.equal((await validateOutboundWebhookUrl("https://[::1]/secret")).ok, false, "blocks bracketed IPv6 loopback");
      assert.equal((await validateOutboundWebhookUrl("https://[::ffff:127.0.0.1]/secret")).ok, false, "blocks IPv4-mapped loopback");
      assert.equal((await validateOutboundWebhookUrl("https://[0:0:0:0:0:ffff:127.0.0.1]/secret")).ok, false, "blocks expanded IPv4-mapped loopback");
      assert.equal((await validateOutboundWebhookUrl("https://[64:ff9b::127.0.0.1]/secret")).ok, false, "blocks NAT64 loopback");
      assert.equal((await validateOutboundWebhookUrl("https://[ff02::1]/multicast")).ok, false, "blocks IPv6 multicast");
      assert.equal(isPrivateOrBlockedIp("0:0:0:0:0:ffff:7f00:1"), true);
      assert.equal(isPrivateOrBlockedIp("64:ff9b::7f00:1"), true);
      assert.equal(isPrivateOrBlockedIp("192.0.0.1"), true);
      assert.equal(isPrivateOrBlockedIp("198.18.0.1"), true);
      assert.equal(isPrivateOrBlockedIp("8.8.8.8"), false);
      assert.ok(signWebhookBody('{"ok":true}', "secret").startsWith("sha256="), "signs webhook body with HMAC-SHA256");

      // 2. Create branching workflow with delay, WhatsApp, email, tag, task & move_lead_stage
      const wf = createWorkflow({
        name: "Lead welcome flow",
        status: "active",
        triggerType: "lead.created",
        triggerConfig: { source: "website" },
        settings: {
          stopOnReply: true,
          stopOnBooked: true,
          stopOnPurchased: true,
          stopOnLost: true,
          stopOnNoShow: false,
          reentryPolicy: "restart",
          respectSendingHours: true,
        },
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

      const { lead } = upsertLead({
        source: "website",
        firstName: "Niamh",
        lastName: "Walsh",
        email: "niamh@example.com",
        phone: "+353871112222",
      });
      await new Promise((r) => setTimeout(r, 80));

      assert.equal(sentWhatsApps.length, 1, "sent immediate WhatsApp on Yes branch");
      assert.equal(sentWhatsApps[0].text, "Hi Niamh via WhatsApp!");
      assert.equal(sentEmails.length, 0, "did not send email yet (waiting on 2h delay)");

      const tasks = listTasksForTenant(s.tid);
      assert.ok(tasks.some((t) => t.title === "Call Niamh Walsh" && t.priority === "high"), "created high-priority task");

      // Check step logs populate body & outputJson
      const paged1 = listWorkflowRunsPaged(wf.id, { q: "Niamh" });
      assert.equal(paged1.total, 1);
      assert.equal(paged1.runs[0].status, "waiting");
      assert.equal(paged1.runs[0].currentStepId, "s_em2");
      const waLog = paged1.runs[0].logs.find((l) => l.stepId === "s_wa");
      assert.equal(waLog?.body, "Hi Niamh via WhatsApp!", "workflow step log exposes rendered message body");

      // Pausing workflow holds waiting runs (pauseInFlightPolicy = "hold")
      updateWorkflow(wf.id, { status: "paused" });
      const LATER = WED_10 + 2 * 3_600_000 + 60_000;
      clock.set(LATER);
      const heldResumed = await dispatchDueWorkflowRuns(s.tid, LATER);
      assert.equal(heldResumed, 0, "paused workflow does NOT execute in-flight waiting runs");
      assert.equal(sentEmails.length, 0);

      // Reactivate workflow -> ticker resumes waiting run
      updateWorkflow(wf.id, { status: "active" });
      const resumed = await dispatchDueWorkflowRuns(s.tid, LATER);
      assert.equal(resumed, 1, "ticker resumed 1 waiting workflow run after reactivation");
      assert.equal(sentEmails.length, 1, "sent delayed follow-up email");
      assert.equal(sentEmails[0].subject, "Follow-up Niamh");

      // No double-counting in listWorkflows()
      const listed = listWorkflows().find((w) => w.id === wf.id);
      assert.equal(listed?.totalRuns, 1, "listWorkflows counts run once without double-counting automation_log");

      const runsAfter = listWorkflowRuns(wf.id);
      assert.equal(runsAfter[0].status, "finished", "run finished after delay + move");
      const movedLead = db.select({ stageId: schema.leads.stageId }).from(schema.leads).where(eq(schema.leads.id, lead.id)).get();
      const nurtureStage = db.select({ id: schema.pipelineStages.id }).from(schema.pipelineStages).where(eq(schema.pipelineStages.systemKey, "nurture")).get();
      assert.equal(movedLead?.stageId, nurtureStage?.id, "lead moved to Long-term nurture stage");

      // 3. Stop-on-reply cancels waiting runs & merges defaultSettingsForTrigger even if settingsJson is "{}"
      const { lead: lead2 } = upsertLead({
        source: "website",
        firstName: "Ciaran",
        email: "ciaran@example.com",
      });
      await new Promise((r) => setTimeout(r, 80));
      assert.equal(sentEmails.length, 2, "email-only lead took No branch");
      db.update(schema.workflows).set({ settingsJson: "{}" }).where(eq(schema.workflows.id, wf.id)).run();
      const stopped = stopWorkflowRunsForContact({ leadId: lead2.id }, "stopOnReply", "Contact replied");
      assert.equal(stopped, 1, "stopOnReply merges defaultSettingsForTrigger when settingsJson is empty");

      // 4. before_event late booking fix: booking 30min before event skips 24h AND 2h reminders!
      const apptWf = createWorkflow({
        name: "Appt confirm + reminders",
        status: "active",
        triggerType: "appointment.booked",
        settings: {
          stopOnReply: false,
          stopOnBooked: false,
          stopOnPurchased: false,
          stopOnLost: false,
          stopOnNoShow: true,
          reentryPolicy: "allow",
          respectSendingHours: false,
          sendingHoursMode: "always",
        },
        steps: [
          { id: "ap_c", type: "send_whatsapp", config: { message: "Confirmed {{first_name}}.[DEPOSIT_LINE]", respectSendingHours: false } },
          { id: "ap_d24", type: "delay", config: { mode: "before_event", value: 24, unit: "hours", skipIfPassed: true } },
          { id: "ap_r24", type: "send_whatsapp", config: { message: "24h reminder", respectSendingHours: false } },
          { id: "ap_d2", type: "delay", config: { mode: "before_event", value: 2, unit: "hours", skipIfPassed: true } },
          { id: "ap_r2", type: "send_whatsapp", config: { message: "2h reminder", respectSendingHours: false } },
        ],
      });

      const client = db
        .insert(schema.clients)
        .values({ firstName: "Orla", lastName: "Kelly", email: "orla@example.com", phone: "+353874445555" })
        .returning()
        .get();
      // Historical lead with doNotContact = true + stale phone — client appointment MUST NOT be blocked or use stale phone!
      const staleLead = db
        .insert(schema.leads)
        .values({ firstName: "OldName", phone: "+353870000000", doNotContact: true, clientId: client.id })
        .returning()
        .get();

      const waBeforeLate = sentWhatsApps.length;
      const lateRunIds = await emitWorkflowEvent({
        type: "appointment.booked",
        clientId: client.id,
        leadId: staleLead.id,
        entityKey: "appointment:901",
        context: { eventAt: LATER + 30 * 60_000, appointmentId: 901 }, // 30 minutes away!
        now: LATER,
      });
      assert.equal(lateRunIds.length, 1, "client appointment ran even though historical lead has doNotContact=true");
      assert.equal(sentWhatsApps.length - waBeforeLate, 1, "late booking sent ONLY instant confirmation, skipped both 24h and 2h reminders");
      assert.equal(sentWhatsApps[sentWhatsApps.length - 1].phone, "+353874445555", "used client phone instead of stale lead phone");
      assert.equal(sentWhatsApps[sentWhatsApps.length - 1].text, "Confirmed Orla.", "no literal [DEPOSIT_LINE] leaked");

      // Booking 6 hours away -> sends confirmation, skips 24h reminder, WAITS for 2h reminder
      const waBefore6h = sentWhatsApps.length;
      const run6hIds = await emitWorkflowEvent({
        type: "appointment.booked",
        clientId: client.id,
        entityKey: "appointment:902",
        context: { eventAt: LATER + 6 * 3_600_000, appointmentId: 902 },
        now: LATER,
      });
      assert.equal(run6hIds.length, 1);
      assert.equal(sentWhatsApps.length - waBefore6h, 1, "6h booking sent confirmation only (skipped 24h)");
      const run6h = db.select().from(schema.workflowRuns).where(eq(schema.workflowRuns.id, run6hIds[0])).get();
      assert.equal(run6h?.status, "waiting");
      assert.equal(run6h?.currentStepId, "ap_r2", "waiting for 2h reminder");

      // Entity-scoped stop: cancelling appointment:902 stops ONLY 902 without touching another appointment:903
      const run903Ids = await emitWorkflowEvent({
        type: "appointment.booked",
        clientId: client.id,
        entityKey: "appointment:903",
        context: { eventAt: LATER + 48 * 3_600_000, appointmentId: 903 },
        now: LATER,
      });
      const stopped902 = stopWorkflowRunsByEntityKey("appointment:902", "Appointment rescheduled");
      assert.equal(stopped902, 1);
      assert.equal(db.select().from(schema.workflowRuns).where(eq(schema.workflowRuns.id, run6hIds[0])).get()?.status, "stopped");
      assert.equal(db.select().from(schema.workflowRuns).where(eq(schema.workflowRuns.id, run903Ids[0])).get()?.status, "waiting", "other appointment unaffected");
      updateWorkflow(apptWf.id, { status: "paused" });

      // 5. send_email respects respectSendingHours + custom sending window
      const NIGHT_3AM = Date.parse("2030-01-17T03:00:00Z"); // Thursday 03:00 Dublin
      clock.set(NIGHT_3AM);
      const emailWindowWf = createWorkflow({
        name: "Quiet hours email",
        status: "active",
        triggerType: "lead.tag_added",
        triggerConfig: { tagSlug: "quiet-test" },
        settings: {
          stopOnReply: false,
          stopOnBooked: false,
          stopOnPurchased: false,
          stopOnLost: false,
          stopOnNoShow: false,
          reentryPolicy: "allow",
          respectSendingHours: true,
          sendingHoursMode: "custom",
          customSendingWindow: { start: "09:30", end: "18:00", days: [1, 2, 3, 4, 5] },
        },
        steps: [
          {
            id: "qe_1",
            type: "send_email",
            config: { subject: "Morning {{first_name}}", body: "Hello!", respectSendingHours: true },
          },
        ],
      });
      const emailsBeforeNight = sentEmails.length;
      const nightRunIds = await emitWorkflowEvent({
        type: "lead.tag_added",
        leadId: lead.id,
        tagSlug: "quiet-test",
        now: NIGHT_3AM,
      });
      assert.equal(nightRunIds.length, 1);
      assert.equal(sentEmails.length, emailsBeforeNight, "3am email deferred to sending hours");
      const nightRun = db.select().from(schema.workflowRuns).where(eq(schema.workflowRuns.id, nightRunIds[0])).get();
      assert.equal(nightRun?.status, "waiting");
      assert.equal(nightRun?.nextRunAt, Date.parse("2030-01-17T09:30:00Z"), "deferred to 09:30 custom window");
      const stoppedAllNight = stopAllRunsForWorkflow(emailWindowWf.id, "Cleanup test");
      assert.equal(stoppedAllNight, 1, "stopAllRunsForWorkflow stopped waiting run");
      updateWorkflow(emailWindowWf.id, { status: "paused" });

      // 5b. delay until_time_of_day + automatic retryPolicy backoff
      const todWf = createWorkflow({
        name: "Wait until 14:00 + retryPolicy",
        status: "active",
        triggerType: "lead.tag_added",
        triggerConfig: { tagSlug: "tod-test" },
        settings: {
          stopOnReply: false,
          stopOnBooked: false,
          stopOnPurchased: false,
          stopOnLost: false,
          stopOnNoShow: false,
          reentryPolicy: "allow",
          respectSendingHours: false,
          sendingHoursMode: "always",
        },
        steps: [
          {
            id: "tod_wait",
            type: "delay",
            config: { mode: "until_time_of_day", value: 0, unit: "minutes", timeOfDay: "14:00", daysOfWeek: [4] }, // Thursday
          },
          {
            id: "tod_em",
            type: "send_email",
            onError: "stop",
            retryPolicy: { maxAttempts: 2, backoffSeconds: 10 },
            config: { subject: "Afternoon {{first_name}}", body: "Hi at 14:00!" },
          },
        ],
      });
      const todRunIds = await emitWorkflowEvent({ type: "lead.tag_added", leadId: lead.id, tagSlug: "tod-test", now: NIGHT_3AM });
      assert.equal(todRunIds.length, 1);
      const todRun = db.select().from(schema.workflowRuns).where(eq(schema.workflowRuns.id, todRunIds[0])).get();
      assert.equal(todRun?.status, "waiting");
      assert.equal(todRun?.nextRunAt, Date.parse("2030-01-17T14:00:00Z"), "until_time_of_day waits until 14:00 Thursday");

      // Dispatch at 14:00 with first email failing -> retryPolicy schedules retry 10s later!
      const THU_14 = Date.parse("2030-01-17T14:00:00Z");
      clock.set(THU_14);
      failNextEmail = true;
      await dispatchDueWorkflowRuns(s.tid, THU_14);
      const todRetry = db.select().from(schema.workflowRuns).where(eq(schema.workflowRuns.id, todRunIds[0])).get();
      assert.equal(todRetry?.status, "waiting", "retryPolicy queued automatic retry");
      assert.equal(todRetry?.retryCount, 1);
      assert.equal(todRetry?.nextRunAt, THU_14 + 10_000, "backoffSeconds applied");
      // Second attempt at +10s succeeds!
      clock.set(THU_14 + 10_000);
      await dispatchDueWorkflowRuns(s.tid, THU_14 + 10_000);
      const todDone = db.select().from(schema.workflowRuns).where(eq(schema.workflowRuns.id, todRunIds[0])).get();
      assert.equal(todDone?.status, "finished", "retryPolicy automatic retry succeeded on attempt 2");
      updateWorkflow(todWf.id, { status: "paused" });

      // 6. Per-step disabled, onError="stop", retryPolicy, and manual retryWorkflowRun
      const WED_11 = Date.parse("2030-01-17T11:00:00Z");
      clock.set(WED_11);
      const errWf = createWorkflow({
        name: "Error & retry test",
        status: "active",
        triggerType: "lead.tag_added",
        triggerConfig: { tagSlug: "err-test" },
        settings: {
          stopOnReply: false,
          stopOnBooked: false,
          stopOnPurchased: false,
          stopOnLost: false,
          stopOnNoShow: false,
          reentryPolicy: "allow",
          respectSendingHours: false,
          sendingHoursMode: "always",
        },
        steps: [
          { id: "e_muted", type: "send_email", disabled: true, config: { subject: "Muted", body: "Should not send" } },
          // Default onError (undefined) must stop immediately at e_fail
          { id: "e_fail", type: "send_email", config: { subject: "Important", body: "Must deliver" } },
          { id: "e_after", type: "add_tag", config: { tag: "reached-after-retry" } },
        ],
      });
      failNextEmail = true;
      const errRuns = await emitWorkflowEvent({ type: "lead.tag_added", leadId: lead.id, tagSlug: "err-test", now: WED_11 });
      const errRunRow = db.select().from(schema.workflowRuns).where(eq(schema.workflowRuns.id, errRuns[0])).get();
      assert.equal(errRunRow?.status, "failed", "default onError ('stop') marks run failed immediately");
      assert.equal(errRunRow?.currentStepId, "e_fail", "preserves exact failed stepId for retry");
      assert.ok(errRunRow?.error?.includes("Simulated SMTP 503"));
      const errListEntry = listWorkflows().find((w) => w.id === errWf.id);
      assert.equal(errListEntry?.failedRuns, 1, "listWorkflows reports failedRuns=1");

      // Verify e_after did NOT execute while failed
      const preRetryLogs = listWorkflowRuns(errWf.id)[0]?.logs ?? [];
      assert.equal(preRetryLogs.some((l) => l.stepId === "e_after"), false, "default onError stopped before e_after");

      // Manual retry resumes from e_fail and finishes e_after!
      const retried = await retryWorkflowRun(errWf.id, errRuns[0], { now: WED_11 + 5000 });
      assert.equal(retried.ok, true);
      if (retried.ok) assert.equal(retried.status, "finished");
      assert.equal(listWorkflows().find((w) => w.id === errWf.id)?.failedRuns, 0, "failedRuns drops to 0 after retry succeeds");
      updateWorkflow(errWf.id, { status: "paused" });

      // Explicit onError="continue" logs failure and proceeds to subsequent steps
      const contWf = createWorkflow({
        name: "Continue on error test",
        status: "active",
        triggerType: "lead.tag_added",
        triggerConfig: { tagSlug: "cont-test" },
        settings: {
          stopOnReply: false,
          stopOnBooked: false,
          stopOnPurchased: false,
          stopOnLost: false,
          stopOnNoShow: false,
          reentryPolicy: "allow",
          respectSendingHours: false,
          sendingHoursMode: "always",
        },
        steps: [
          { id: "c_fail", type: "send_email", onError: "continue", config: { subject: "Optional", body: "May fail" } },
          { id: "c_after", type: "add_tag", config: { tag: "continued-past-error" } },
        ],
      });
      failNextEmail = true;
      const contRuns = await emitWorkflowEvent({ type: "lead.tag_added", leadId: lead.id, tagSlug: "cont-test", now: WED_11 });
      const contRun = listWorkflowRuns(contWf.id).find((r) => r.id === contRuns[0]);
      assert.equal(contRun?.status, "finished", "onError='continue' finishes run cleanly");
      assert.ok(contRun?.logs.some((l) => l.stepId === "c_fail" && l.status === "failed"));
      assert.ok(contRun?.logs.some((l) => l.stepId === "c_after" && l.status === "ok"));
      updateWorkflow(contWf.id, { status: "paused" });

      // 7. Stuck active run reaper
      const stuckRun = db
        .insert(schema.workflowRuns)
        .values({
          workflowId: wf.id,
          status: "active",
          contactType: "lead",
          leadId: lead.id,
          triggerEvent: "lead.created",
          currentStepId: "s_em2",
          claimedAt: WED_11 - 10 * 60_000,
          startedAt: WED_11 - 10 * 60_000,
        })
        .returning()
        .get();
      await dispatchDueWorkflowRuns(s.tid, WED_11);
      const reaped = db.select().from(schema.workflowRuns).where(eq(schema.workflowRuns.id, stuckRun.id)).get();
      assert.equal(reaped?.status, "failed", "reaps stuck active runs older than 5m");

      // 8. New actions: send_client_chat, update_custom_field, update_lead_field (do_not_call), assign_staff_owner (round_robin), cancel_other_workflows, trigger_workflow
      const staff1 = controlDb
        .insert(schema.users)
        .values({ email: `s1_${Date.now()}@test.local`, passwordHash: "x", name: "Staff One", isActive: true })
        .returning()
        .get();
      const staff2 = controlDb
        .insert(schema.users)
        .values({ email: `s2_${Date.now()}@test.local`, passwordHash: "x", name: "Staff Two", isActive: true })
        .returning()
        .get();
      controlDb
        .insert(schema.memberships)
        .values([
          { userId: staff1.id, tenantId: s.tid, role: "staff", isActive: true },
          { userId: staff2.id, tenantId: s.tid, role: "staff", isActive: true },
        ])
        .run();

      const childWf = createWorkflow({
        name: "Child chained workflow",
        status: "active",
        triggerType: "lead.tag_added",
        triggerConfig: { tagSlug: "never-direct" },
        settings: {
          stopOnReply: false,
          stopOnBooked: false,
          stopOnPurchased: false,
          stopOnLost: false,
          stopOnNoShow: false,
          reentryPolicy: "allow",
          respectSendingHours: false,
          sendingHoursMode: "always",
        },
        steps: [{ id: "ch_1", type: "update_custom_field", config: { fieldKey: "chained_flag", value: "yes" } }],
      });

      const actionsWf = createWorkflow({
        name: "All new actions",
        status: "active",
        triggerType: "form.submitted",
        triggerConfig: {
          formSlug: "intake",
          entryConditions: { match: "all", conditions: [{ id: "ec1", field: "has_email", operator: "is_true" }] },
        },
        settings: {
          stopOnReply: false,
          stopOnBooked: false,
          stopOnPurchased: false,
          stopOnLost: false,
          stopOnNoShow: false,
          reentryPolicy: "skip_if_active",
          respectSendingHours: false,
          sendingHoursMode: "always",
        },
        steps: [
          { id: "a_rr", type: "assign_staff_owner", config: { mode: "round_robin", userIds: [staff1.id, staff2.id] } },
          { id: "a_dnc", type: "update_lead_field", config: { field: "do_not_call", value: "true" } },
          { id: "a_cf", type: "update_custom_field", config: { fieldKey: "fitness_goal", value: "Marathon" } },
          { id: "a_chat", type: "send_client_chat", config: { message: "Welcome {{first_name}}!" } },
          { id: "a_trig", type: "trigger_workflow", config: { targetWorkflowId: childWf.id } },
        ],
      });

      // Link lead to client so client chat works too
      db.update(schema.leads).set({ clientId: client.id }).where(eq(schema.leads.id, lead.id)).run();
      const actRuns = await emitWorkflowEvent({
        type: "form.submitted",
        formSlug: "intake",
        leadId: lead.id,
        clientId: client.id,
        now: WED_11,
      });
      assert.equal(actRuns.length, 1);

      const updatedLead = db.select().from(schema.leads).where(eq(schema.leads.id, lead.id)).get();
      assert.equal(updatedLead?.assignedUserId, staff1.id, "round-robin assigned first staff");
      assert.equal(updatedLead?.doNotCall, true, "updated do_not_call field");
      const leadCfs = getEntityCustomFields("lead", lead.id);
      assert.equal(leadCfs.find((c) => c.key === "fitness_goal")?.value, "Marathon", "updated custom field");
      assert.equal(leadCfs.find((c) => c.key === "chained_flag")?.value, "yes", "trigger_workflow executed child workflow");
      const cMsgs = getClientMessages(client.id);
      assert.ok(cMsgs.some((m) => m.content === "Welcome Niamh!"), "send_client_chat wrote outbound client message");

      // Second trigger on round-robin picks staff2
      await emitWorkflowEvent({ type: "form.submitted", formSlug: "intake", leadId: lead2.id, now: WED_11 + 1000 });
      const updatedLead2 = db.select().from(schema.leads).where(eq(schema.leads.id, lead2.id)).get();
      assert.equal(updatedLead2?.assignedUserId, staff2.id, "round-robin advanced to second staff");
      updateWorkflow(actionsWf.id, { status: "paused" });

      // 9. Dry run simulates in-memory contact mutations (add_tag -> branch sees tag!)
      const dryWf = createWorkflow({
        name: "Dry run mutation sim",
        status: "draft",
        triggerType: "lead.created",
        steps: [
          { id: "dr_1", type: "add_tag", config: { tag: "vip-sim" } },
          {
            id: "dr_2",
            type: "branch",
            config: {
              match: "all",
              conditions: [{ id: "dc1", field: "has_tag", operator: "equals", value: "vip-sim" }],
              yesLabel: "VIP",
              noLabel: "Normal",
              yesSteps: [{ id: "dr_y", type: "send_email", config: { subject: "VIP!", body: "Hello VIP" } }],
              noSteps: [{ id: "dr_n", type: "send_email", config: { subject: "Standard", body: "Hello" } }],
            },
          },
        ],
      });
      const beforeEmails = sentEmails.length;
      const dry = await dryRunWorkflow(dryWf, { leadId: lead.id });
      assert.ok(dry.trace.some((t) => t.stepId === "dr_y"), "dry-run branch saw virtually added tag and took Yes path");
      assert.equal(sentEmails.length, beforeEmails, "dry run sent zero real emails");

      // 10. Custom pipeline stage (stage:<id>) works for trigger + move_lead_stage + stopLeadSequenceWorkflowRuns
      const customCol = db
        .insert(schema.pipelineStages)
        .values({ pipelineId: 1, name: "Custom VIP Hold", colour: "#555", position: 88, role: null, systemKey: null })
        .returning()
        .get();
      const colWf = createWorkflow({
        name: "Custom stage trigger",
        status: "active",
        triggerType: "lead.stage_changed",
        triggerConfig: { stageRef: `stage:${customCol.id}` },
        steps: [{ id: "cs_w", type: "delay", config: { mode: "after", value: 1, unit: "hours", respectSendingHours: false } }],
      });
      const colRuns = await emitWorkflowEvent({
        type: "lead.stage_changed",
        leadId: lead.id,
        stage: { id: customCol.id, role: null, systemKey: null },
        now: WED_11,
      });
      assert.equal(colRuns.length, 1, "custom stage:<id> trigger fired");
      const seqStopped = stopLeadSequenceWorkflowRuns(lead.id, "Moved by staff");
      assert.equal(seqStopped, 1, "stopLeadSequenceWorkflowRuns stopped waiting lead workflow");
      updateWorkflow(colWf.id, { status: "paused" });

      // 11. Inbound webhook -> create_or_update_lead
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
        now: WED_11,
      });
      assert.equal(whRuns.length, 1, "webhook workflow ran");
      assert.ok(
        sentEmails.some((e) => e.to === "maeve@example.com" && e.subject === "Welcome Maeve"),
        "downstream step used created lead",
      );
    });

    console.log("workflows/engine: ok");
  } finally {
    setFlowTransportForTests(undefined);
    s.cleanup();
  }
})();
