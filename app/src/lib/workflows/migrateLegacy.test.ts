// Run: npm test -- src/lib/workflows/migrateLegacy.test.ts
import "../leadFlows/testing/stubs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const requireLocal = createRequire(import.meta.url);

(async () => {
  const h = requireLocal("../leadFlows/testing/harness") as typeof import("../leadFlows/testing/harness");
  const { runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const { db, schema } = requireLocal("../db") as typeof import("../db");
  const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
  const { columnMatches, isColumnRef } = requireLocal("../leadFlows/flowModel") as typeof import("../leadFlows/flowModel");
  const { ensureLegacyAutomationsMigrated, repairMigratedWorkflows } = requireLocal("./migrateLegacy") as typeof import("./migrateLegacy");
  const {
    createWorkflowFolder,
    deleteWorkflow,
    deleteWorkflowFolder,
    ensureStarterWorkflowFolders,
    getWorkflowBuilderLookups,
    getWorkflowBySlugOrId,
    getWorkflowStepCounts,
    isHandledByWorkflow,
    listWorkflowFolders,
    listWorkflowRuns,
    listWorkflows,
    updateWorkflow,
    updateWorkflowFolder,
  } = requireLocal("./store") as typeof import("./store");

  const s = h.makeScratchTenant("wf-migrate-legacy-test");
  try {
    await runWithTenant(s.tid, () => {
      db.insert(schema.automationTriggers)
        .values({
          key: "new_lead",
          enabled: true,
          externalEnabled: false,
          finishColumn: "key:nurture",
          finishAfterValue: 14,
          finishAfterUnit: "days",
        })
        .run();
      db.insert(schema.automationMessages)
        .values([
          {
            triggerKey: "new_lead",
            position: 0,
            channel: "whatsapp",
            subject: null,
            template: "Hi [FIRST_NAME], info on HBOT!",
            delayValue: 0,
            delayUnit: "minutes",
            matchInterest: "hbot, hyperbaric",
          },
          {
            triggerKey: "new_lead",
            position: 1,
            channel: "whatsapp",
            subject: null,
            template: "Hi [FIRST_NAME], general info!",
            delayValue: 0,
            delayUnit: "minutes",
            matchInterest: "other",
          },
          {
            triggerKey: "new_lead",
            position: 2,
            channel: "email",
            subject: "Checking in [FIRST_NAME]",
            template: "Just checking in.",
            delayValue: 2,
            delayUnit: "days",
            matchInterest: null,
          },
        ])
        .run();

      assert.equal(isHandledByWorkflow("new_lead"), false, "unmigrated tenant is not handled by workflow yet");

      const count1 = ensureLegacyAutomationsMigrated();
      assert.ok(count1 >= 15, `migrated all active catalog triggers (got ${count1})`);
      assert.equal(isHandledByWorkflow("new_lead"), true, "migrated trigger is now handled by workflow");

      const count2 = ensureLegacyAutomationsMigrated();
      assert.equal(count2, 0, "second migration pass is a no-op");

      const newLead = getWorkflowBySlugOrId("new_lead");
      assert.ok(newLead, "new_lead workflow exists by slug");
      assert.equal(newLead.status, "active");
      assert.equal(newLead.triggerType, "lead.created");
      assert.equal(newLead.steps[0]?.type, "branch", "interest variants convert to branch step");
      assert.equal(newLead.steps[1]?.type, "delay");
      assert.equal(newLead.steps[2]?.type, "send_email");
      assert.equal(newLead.steps[3]?.type, "delay");
      assert.equal(newLead.steps[4]?.type, "move_lead_stage");

      // Zero 0-step migrated workflows (client_check_in & initial_qa_form map chat -> send_client_chat)
      const checkIn = getWorkflowBySlugOrId("client_check_in");
      const initialQa = getWorkflowBySlugOrId("initial_qa_form");
      assert.ok(checkIn && checkIn.steps.length >= 1, "client_check_in migrates with >=1 step");
      assert.equal(checkIn.steps[0]?.type, "send_client_chat", "client_check_in uses send_client_chat");
      assert.ok(initialQa && initialQa.steps.length >= 1, "initial_qa_form migrates with >=1 step");
      assert.equal(initialQa.steps[0]?.type, "send_client_chat", "initial_qa_form uses send_client_chat");

      // lead_nurture does not add a marketing_consent gate (new leads opt in on arrival;
      // unsubscribes and Do Not Contact still halt sends, and emails keep includeUnsubscribe).
      const nurture = getWorkflowBySlugOrId("lead_nurture");
      assert.ok(nurture, "lead_nurture migrated");
      assert.notEqual(nurture.steps[0]?.type, "filter", "lead_nurture does not prepend a consent filter");
      const checkNoConsentGate = (steps: typeof nurture.steps): void => {
        for (const st of steps) {
          if (st.type === "send_whatsapp" || st.type === "send_email") {
            assert.equal(st.config.requireMarketingConsent, false, `step ${st.id} does not gate on marketing consent`);
            if (st.type === "send_email") {
              assert.equal(st.config.includeUnsubscribe, true, `email step ${st.id} keeps unsubscribe link`);
            }
          } else if (st.type === "branch") {
            checkNoConsentGate(st.config.yesSteps);
            checkNoConsentGate(st.config.noSteps);
          }
        }
      };
      checkNoConsentGate(nurture.steps);

      // appointment_reminder preserves 08:00-21:00 sending hours guard; appointment_confirmed sends always
      const apptRem = getWorkflowBySlugOrId("appointment_reminder");
      const apptConf = getWorkflowBySlugOrId("appointment_confirmed");
      assert.equal(apptRem?.settings.respectSendingHours, true);
      assert.equal(apptRem?.settings.sendingHoursMode, "custom");
      assert.equal(apptRem?.settings.customSendingWindow?.start, "08:00");
      assert.equal(apptConf?.settings.respectSendingHours, false);
      assert.equal(apptConf?.settings.sendingHoursMode, "always");

      const all = listWorkflows();
      assert.equal(all.some((w) => w.legacyTriggerKey === "supplement_plan_added"), false, "coming_soon triggers are not migrated");
      assert.equal(all.filter((w) => w.steps.length === 0).length, 0, "zero 0-step migrated workflows");

      // Starter folders organize migrated workflows into 3 clean groups, idempotently
      ensureStarterWorkflowFolders();
      ensureStarterWorkflowFolders();
      const folders1 = listWorkflowFolders();
      assert.equal(folders1.length, 3, "created 3 starter folders");
      const newLeadAfter = getWorkflowBySlugOrId("new_lead");
      assert.ok(newLeadAfter?.folderId != null, "new_lead filed into starter folder");

      // Create, rename, move workflow into custom folder, then delete folder -> workflow stays unfiled
      const custom = createWorkflowFolder({ name: "Q1 Campaign", color: "#ec4899" });
      const renamed = updateWorkflowFolder(custom.id, { name: "Spring Promo" });
      assert.equal(renamed?.name, "Spring Promo");
      updateWorkflow(newLeadAfter!.id, { folderId: custom.id });
      assert.equal(getWorkflowBySlugOrId("new_lead")?.folderId, custom.id);
      assert.equal(deleteWorkflowFolder(custom.id), true);
      assert.equal(getWorkflowBySlugOrId("new_lead")?.folderId, null, "deleting folder unfiles workflows safely");

      // Pausing a migrated workflow syncs automation_triggers.enabled = false
      updateWorkflow(newLeadAfter!.id, { status: "paused" });
      const trigPaused = db.select().from(schema.automationTriggers).where(eq(schema.automationTriggers.key, "new_lead")).get();
      assert.equal(trigPaused?.enabled, false, "pausing migrated workflow disables legacy automation_triggers row");
      updateWorkflow(newLeadAfter!.id, { status: "active" });
      const trigActive = db.select().from(schema.automationTriggers).where(eq(schema.automationTriggers.key, "new_lead")).get();
      assert.equal(trigActive?.enabled, true, "re-activating migrated workflow re-enables legacy row");

      // Historical automation_log sends surface inside listWorkflowRuns + getWorkflowStepCounts
      db.insert(schema.automationLog)
        .values({
          triggerKey: "new_lead",
          triggerName: "New lead (website or Facebook)",
          channel: "whatsapp",
          subject: null,
          sentTo: "+353871234567",
          status: "sent",
          messagePosition: 0,
          body: "Hi Aoife, info on HBOT!",
          sentAt: new Date(),
        })
        .run();
      const histRuns = listWorkflowRuns(newLeadAfter!.id);
      assert.ok(histRuns.length >= 1, "historical sends appear in Runs tab");
      assert.equal(histRuns[0].logs[0]?.body, "Hi Aoife, info on HBOT!");
      const stepCnts = getWorkflowStepCounts(newLeadAfter!.id);
      assert.equal(stepCnts["mig_new_lead_msg_0"]?.ok, 1, "step counts include historical sends");

      // Custom pipeline stage ref parity (stage:<id> emitted, and both stage: and id: accepted by flowModel)
      const customStage = db
        .insert(schema.pipelineStages)
        .values({ pipelineId: 1, name: "Holding VIP", colour: "#888888", position: 99, role: null, systemKey: null })
        .returning()
        .get();
      const lookups = getWorkflowBuilderLookups(s.tid);
      const foundStage = lookups.stages.find((st) => st.id === customStage.id);
      assert.equal(foundStage?.ref, `stage:${customStage.id}`, "lookups emit stage:<id> for custom stages");
      assert.equal(isColumnRef(`stage:${customStage.id}`), true);
      assert.equal(isColumnRef(`id:${customStage.id}`), true);
      assert.equal(columnMatches(`stage:${customStage.id}`, { id: customStage.id, role: null, systemKey: null }), true);
      assert.equal(columnMatches(`id:${customStage.id}`, { id: customStage.id, role: null, systemKey: null }), true);
      assert.ok(Array.isArray(lookups.customFields), "lookups include customFields");
      assert.ok(Array.isArray(lookups.workflows) && lookups.workflows.length >= 15, "lookups include workflows");
      assert.ok(typeof lookups.timeZone === "string" && lookups.timeZone.length > 0, "lookups include timeZone");
      assert.ok(lookups.defaultSendingWindow.start, "lookups include defaultSendingWindow");

      // Idempotent repairMigratedWorkflows() fixes simulated pre-fix DB state
      db.update(schema.workflows).set({ stepsJson: "[]" }).where(eq(schema.workflows.legacyTriggerKey, "client_check_in")).run();
      db.update(schema.workflows).set({ stepsJson: "[]" }).where(eq(schema.workflows.legacyTriggerKey, "initial_qa_form")).run();
      db.update(schema.workflows)
        .set({
          stepsJson: JSON.stringify([
            {
              id: "mig_lead_nurture_consent_filter",
              type: "filter",
              label: "Agreed to marketing",
              config: {
                match: "all",
                conditions: [{ id: "c1", field: "marketing_consent", operator: "is_true", value: "" }],
              },
            },
            {
              id: "mig_lead_nurture_msg_0",
              type: "send_whatsapp",
              config: { message: "Promo!", requireMarketingConsent: true },
            },
          ]),
        })
        .where(eq(schema.workflows.legacyTriggerKey, "lead_nurture"))
        .run();
      db.update(schema.workflows)
        .set({
          settingsJson: JSON.stringify({
            stopOnReply: false,
            stopOnBooked: false,
            stopOnPurchased: false,
            stopOnLost: false,
            stopOnNoShow: true,
            reentryPolicy: "allow",
            respectSendingHours: false,
          }),
        })
        .where(eq(schema.workflows.legacyTriggerKey, "appointment_reminder"))
        .run();

      const rep1 = repairMigratedWorkflows();
      assert.ok(rep1.repairedKeys.includes("client_check_in"));
      assert.ok(rep1.repairedKeys.includes("initial_qa_form"));
      assert.ok(rep1.repairedKeys.includes("lead_nurture"));
      assert.ok(rep1.repairedKeys.includes("appointment_reminder"));
      assert.equal(getWorkflowBySlugOrId("client_check_in")?.steps[0]?.type, "send_client_chat");
      assert.equal(getWorkflowBySlugOrId("lead_nurture")?.steps[0]?.type, "send_whatsapp");
      assert.equal(getWorkflowBySlugOrId("appointment_reminder")?.settings.respectSendingHours, true);

      const rep2 = repairMigratedWorkflows();
      assert.deepEqual(rep2.repairedKeys, [], "second repairMigratedWorkflows call is a pure no-op");

      // Deleting ALL workflows must NOT re-seed on next ensureLegacyAutomationsMigrated(), and disables automation_triggers
      for (const w of listWorkflows()) {
        deleteWorkflow(w.id);
      }
      assert.equal(listWorkflows().length, 0);
      const trigAfterDelete = db.select().from(schema.automationTriggers).where(eq(schema.automationTriggers.key, "new_lead")).get();
      assert.equal(trigAfterDelete?.enabled, false, "deleting migrated workflow sets legacy trigger enabled=false");
      assert.equal(ensureLegacyAutomationsMigrated(), 0, "deleting all workflows never re-seeds legacy automations");
      assert.equal(listWorkflows().length, 0);
    });
    console.log("workflows/migrateLegacy: ok");
  } finally {
    s.cleanup();
  }
})();
