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
  const { getWorkflowBySlugOrId, isHandledByWorkflow, listWorkflows } = requireLocal("./store") as typeof import("./store");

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
    });
    console.log("workflows/migrateLegacy: ok");
  } finally {
    s.cleanup();
  }
})();
