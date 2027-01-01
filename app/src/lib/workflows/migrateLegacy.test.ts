// Run: npm test -- src/lib/workflows/migrateLegacy.test.ts
import "../leadFlows/testing/stubs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const requireLocal = createRequire(import.meta.url);

(async () => {
  const h = requireLocal("../leadFlows/testing/harness") as typeof import("../leadFlows/testing/harness");
  const { runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const { db, schema } = requireLocal("../db") as typeof import("../db");
  const { ensureLegacyAutomationsMigrated } = requireLocal("./migrateLegacy") as typeof import("./migrateLegacy");
  const {
    createWorkflowFolder,
    deleteWorkflowFolder,
    ensureStarterWorkflowFolders,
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

      const all = listWorkflows();
      assert.equal(all.some((w) => w.legacyTriggerKey === "supplement_plan_added"), false, "coming_soon triggers are not migrated");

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
    });
    console.log("workflows/migrateLegacy: ok");
  } finally {
    s.cleanup();
  }
})();
