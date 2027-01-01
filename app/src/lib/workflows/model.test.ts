// Run: npm test -- src/lib/workflows/model.test.ts
import assert from "node:assert/strict";

import {
  cloneStepWithFreshIds,
  countSteps,
  deleteStepInTree,
  evaluateConditions,
  findNextStepAfter,
  findStepById,
  insertStepInTree,
  renderWorkflowTemplate,
  validateWorkflowSteps,
  type WorkflowStep,
} from "./model";

const sampleSteps: WorkflowStep[] = [
  { id: "s1", type: "add_tag", config: { tag: "new" } },
  {
    id: "s2",
    type: "branch",
    config: {
      match: "all",
      conditions: [{ id: "c1", field: "therapy_interest", operator: "contains_any", value: "hbot, hyperbaric" }],
      yesSteps: [
        { id: "y1", type: "delay", config: { mode: "after", value: 1, unit: "days" } },
        { id: "y2", type: "send_whatsapp", config: { message: "Hi {{first_name}} about HBOT" } },
      ],
      noSteps: [
        { id: "n1", type: "send_email", config: { subject: "Welcome [FIRST_NAME]", body: "Hello!" } },
      ],
    },
  },
  { id: "s3", type: "move_lead_stage", config: { stageRef: "key:nurture" } },
];

// 1. Step tree navigation & continuation after branches
assert.equal(countSteps(sampleSteps), 6);
assert.equal(findStepById(sampleSteps, "y2")?.type, "send_whatsapp");
assert.equal(findNextStepAfter(sampleSteps, "s1")?.id, "s2");
assert.equal(findNextStepAfter(sampleSteps, "y1")?.id, "y2");
assert.equal(findNextStepAfter(sampleSteps, "y2")?.id, "s3", "end of yes branch continues to s3");
assert.equal(findNextStepAfter(sampleSteps, "n1")?.id, "s3", "end of no branch continues to s3");
assert.equal(findNextStepAfter(sampleSteps, "s3"), null);

// 2. Tree mutations
const inserted = insertStepInTree(
  sampleSteps,
  { parentBranchId: "s2", track: "no", index: 1 },
  { id: "n2", type: "add_tag", config: { tag: "email-path" } },
);
assert.equal(countSteps(inserted), 7);
assert.equal(findNextStepAfter(inserted, "n1")?.id, "n2");
assert.equal(findNextStepAfter(inserted, "n2")?.id, "s3");

const removed = deleteStepInTree(inserted, "n2");
assert.equal(countSteps(removed), 6);

const cloned = cloneStepWithFreshIds(sampleSteps[1]);
assert.notEqual(cloned.id, "s2");
assert.equal(cloned.type, "branch");
if (cloned.type === "branch") {
  assert.notEqual(cloned.config.yesSteps[0].id, "y1");
}

// 3. Conditions
assert.equal(
  evaluateConditions(
    "all",
    [
      { id: "1", field: "therapy_interest", operator: "contains_any", value: "hbot, hyperbaric" },
      { id: "2", field: "has_phone", operator: "is_true" },
      { id: "3", field: "lead_score", operator: "greater_than", value: "50" },
    ],
    { therapyInterest: "Hyperbaric Oxygen", phone: "+353871234567", leadScore: 78 },
  ),
  true,
);

assert.equal(
  evaluateConditions(
    "all",
    [{ id: "1", field: "webhook_field", fieldPath: "plan.tier", operator: "equals", value: "pro" }],
    { webhook: { plan: { tier: "PRO" } } },
  ),
  true,
);

// 4. Template interpolation (both {{var}} and legacy [VAR] + webhook dot paths)
assert.equal(
  renderWorkflowTemplate("Hi {{first_name}} ([BUSINESS_NAME]) - ref {{webhook.meta.id}}", {
    firstName: "Aoife",
    businessName: "Optimal Health",
    webhook: { meta: { id: "Z-42" } },
  }),
  "Hi Aoife (Optimal Health) - ref Z-42",
);

// 5. Validation
assert.deepEqual(validateWorkflowSteps(sampleSteps), []);
const bad = validateWorkflowSteps([{ id: "bad1", type: "send_whatsapp", config: { message: "   " } }]);
assert.equal(bad.length, 1);

console.log("workflows/model: ok");
