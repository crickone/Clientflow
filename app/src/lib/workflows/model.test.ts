// Run: npm test -- src/lib/workflows/model.test.ts
import assert from "node:assert/strict";

import {
  cloneStepWithFreshIds,
  countSteps,
  deleteStepInTree,
  evaluateConditionRule,
  evaluateConditions,
  findNextStepAfter,
  findStepById,
  insertStepInTree,
  lookupDotPath,
  redactWorkflowSecrets,
  renderWorkflowTemplate,
  validateWorkflowSteps,
  type WorkflowDefinition,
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

// 3. Conditions: basic + numeric null/"" guard + has_tag + new fields/operators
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

// Numeric null / "" bug regression check
assert.equal(
  evaluateConditionRule({ id: "n1", field: "lead_score", operator: "less_than", value: "50" }, { leadScore: null }),
  false,
  "null lead_score must NOT coerce to 0 and match less_than 50",
);
assert.equal(
  evaluateConditionRule({ id: "n2", field: "lead_score", operator: "less_or_equal", value: "0" }, { leadScore: null }),
  false,
  "null lead_score must NOT match less_or_equal 0",
);
assert.equal(
  evaluateConditionRule({ id: "n3", field: "lead_score", operator: "greater_or_equal", value: "50" }, { leadScore: 50 }),
  true,
);
assert.equal(
  evaluateConditionRule({ id: "n4", field: "lead_score", operator: "less_or_equal", value: "50" }, { leadScore: 50 }),
  true,
);
assert.equal(
  evaluateConditionRule(
    { id: "n5", field: "webhook_field", fieldPath: "score", operator: "less_than", value: "10" },
    { webhook: { score: "" } },
  ),
  false,
  "empty string webhook score must NOT coerce to 0",
);

// has_tag exact equals vs contains_any vs in_list
assert.equal(
  evaluateConditionRule({ id: "t1", field: "has_tag", operator: "equals", value: "vip" }, { tags: ["not-vip"] }),
  false,
  "has_tag equals must require exact match, not substring",
);
assert.equal(
  evaluateConditionRule({ id: "t2", field: "has_tag", operator: "equals", value: "vip" }, { tags: ["vip", "warm"] }),
  true,
);
assert.equal(
  evaluateConditionRule({ id: "t3", field: "has_tag", operator: "contains_any", value: "hot, vip" }, { tags: ["vip"] }),
  true,
  "has_tag contains_any splits comma-separated list",
);
assert.equal(
  evaluateConditionRule({ id: "t4", field: "has_tag", operator: "not_in_list", value: "vip, hot" }, { tags: ["cold"] }),
  true,
);

// New condition fields & operators
assert.equal(
  evaluateConditions(
    "all",
    [
      { id: "f1", field: "custom_field", fieldPath: "goal", operator: "starts_with", value: "fat" },
      { id: "f2", field: "contact_type", operator: "equals", value: "client" },
      { id: "f3", field: "assigned_staff_id", operator: "in_list", value: "10, 12, 15" },
      { id: "f4", field: "reply_text", operator: "ends_with", value: "please" },
      { id: "f5", field: "reply_channel", operator: "equals", value: "whatsapp" },
      { id: "f6", field: "day_of_week", operator: "in_list", value: "mon, tue, wed" },
    ],
    {
      custom: { goal: "Fat loss & energy" },
      contactType: "client",
      assignedStaffId: 12,
      replyText: "Book me in please",
      replyChannel: "whatsapp",
      dayOfWeek: "monday",
    },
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

// Prototype pollution guard in lookupDotPath
assert.equal(lookupDotPath({ a: 1 }, "__proto__.toString"), undefined);
assert.equal(lookupDotPath({ a: 1 }, "constructor.prototype"), undefined);
assert.equal(lookupDotPath({ a: 1 }, "toString"), undefined);
assert.equal(lookupDotPath({ nested: { ok: "yes" } }, "nested.ok"), "yes");

// 4. Template interpolation: {{var}}, [VAR], fallback syntax, missing known tokens -> "", custom.*
assert.equal(
  renderWorkflowTemplate("Hi {{first_name}} ([BUSINESS_NAME]) - ref {{webhook.meta.id}}", {
    firstName: "Aoife",
    businessName: "Optimal Health",
    webhook: { meta: { id: "Z-42" } },
  }),
  "Hi Aoife (Optimal Health) - ref Z-42",
);

assert.equal(
  renderWorkflowTemplate("Confirmed at 09:00.[DEPOSIT_LINE] Link: {{booking_link}}", {
    depositLine: null,
    bookingLink: null,
  }),
  "Confirmed at 09:00. Link: ",
  "missing known variables including [DEPOSIT_LINE] render to empty string instead of leaking raw token",
);

assert.equal(
  renderWorkflowTemplate(
    "Hi {{first_name | there}}, goal: {{custom.main_goal | feeling better}}, from {{business_name | our team}} ({{webhook.ref | N/A}})",
    {
      firstName: "",
      custom: {},
      businessName: "Optimal Health",
      webhook: {},
    },
  ),
  "Hi there, goal: feeling better, from Optimal Health (N/A)",
  "fallback syntax {{var | default}} works across standard, custom, and webhook variables",
);

assert.equal(
  renderWorkflowTemplate("Hi {{first_name | there}}, goal: {{custom.main_goal | none}} ({{assigned_staff_name}})", {
    firstName: "Liam",
    custom: { main_goal: "Recovery" },
    assignedStaffName: "Dr. Sarah",
  }),
  "Hi Liam, goal: Recovery (Dr. Sarah)",
);

// 5. Validation: duplicate step ids, unknown step types, new steps, muted steps
assert.deepEqual(validateWorkflowSteps(sampleSteps), []);

const badEmpty = validateWorkflowSteps([{ id: "bad1", type: "send_whatsapp", config: { message: "   " } }]);
assert.equal(badEmpty.length, 1);

const mutedEmpty = validateWorkflowSteps([{ id: "muted1", type: "send_whatsapp", disabled: true, config: { message: "" } }]);
assert.deepEqual(mutedEmpty, [], "disabled step skips content errors");

const dupErrors = validateWorkflowSteps([
  { id: "dup", type: "add_tag", config: { tag: "a" } },
  {
    id: "b1",
    type: "branch",
    config: {
      match: "all",
      conditions: [],
      yesSteps: [{ id: "dup", type: "add_tag", config: { tag: "b" } }],
      noSteps: [],
    },
  },
]);
assert.ok(dupErrors.some((e) => e.includes("Duplicate step id")), "detects duplicate step IDs across branches");

const unknownTypeErrors = validateWorkflowSteps([
  { id: "u1", type: "not_a_real_step" as WorkflowStep["type"], config: {} } as unknown as WorkflowStep,
]);
assert.ok(unknownTypeErrors.some((e) => e.includes("Unknown step type")), "rejects unknown step types");

const newStepErrors = validateWorkflowSteps([
  { id: "d1", type: "delay", config: { mode: "until_time_of_day", value: 0, unit: "minutes", timeOfDay: "99:99" } },
  { id: "as1", type: "assign_staff_owner", config: { mode: "fixed", userId: null } },
  { id: "tw1", type: "trigger_workflow", config: { targetWorkflowId: null } },
  { id: "cc1", type: "send_client_chat", config: { message: " " } },
  { id: "cp1", type: "send_client_push", config: { title: "", body: "" } },
  { id: "cf1", type: "update_custom_field", config: { fieldKey: "", value: "x" } },
  { id: "wh1", type: "send_webhook", config: { url: "https://example.com", payloadMode: "custom", customBodyJson: "{bad json" } },
]);
assert.equal(newStepErrors.length, 7, `expected 7 validation errors, got ${newStepErrors.length}: ${newStepErrors.join("; ")}`);

// 6. Secret redaction for non-admin reads
const secretWf: WorkflowDefinition = {
  id: 1,
  slug: null,
  legacyTriggerKey: null,
  folderId: null,
  name: "Hook",
  description: "",
  status: "active",
  triggerType: "webhook.received",
  triggerConfig: { secretHeader: "top-secret-header" },
  steps: [
    {
      id: "wh1",
      type: "send_webhook",
      config: {
        url: "https://hooks.example.com/1",
        headers: [{ key: "Authorization", value: "Bearer secret-token" }],
        payloadMode: "default",
        signingSecret: "hmac-secret",
      },
    },
  ],
  settings: {
    stopOnReply: false,
    stopOnBooked: false,
    stopOnPurchased: false,
    stopOnLost: false,
    stopOnNoShow: false,
    reentryPolicy: "allow",
    respectSendingHours: false,
  },
  webhookToken: "wf_1_0123456789abcdef0123456789abcdef",
  templateId: null,
  createdAt: 0,
  updatedAt: 0,
};
const masked = redactWorkflowSecrets(secretWf);
assert.equal(masked.webhookToken, "••••••••");
assert.equal(masked.triggerConfig.secretHeader, "••••••••");
if (masked.steps[0].type === "send_webhook") {
  assert.equal(masked.steps[0].config.headers?.[0]?.value, "••••••••");
  assert.equal(masked.steps[0].config.signingSecret, "••••••••");
}

console.log("workflows/model: ok");
