// Run: npm test -- src/lib/adonis/editLearningModel.test.ts
import assert from "node:assert/strict";

import {
  analyzeMessageEdit,
  appendEditExample,
  EMPTY_EDIT_LEARNING_STORE,
  formatLearnedStylePrompt,
  normalizeEditLearningStore,
  redactPii,
  upsertLearnedRule,
} from "./editLearningModel";

// 1. Trivial / identical edits are ignored; substantive edits are captured.
assert.equal(
  analyzeMessageEdit({
    channel: "whatsapp",
    aiDraft: "Hi Sarah, we have space tomorrow at 5pm.",
    humanFinal: "Hi Sarah, we have space tomorrow at 5pm!",
  }).shouldLearn,
  false,
);

const vocabEdit = analyzeMessageEdit({
  channel: "whatsapp",
  aiDraft: "Hi Sarah, our treatments are 60 minutes long. Kind regards, Alder Studio.",
  humanFinal: "Hey Sarah, our sessions are 60 mins — want Tuesday 5pm or Thursday 6pm?",
});
assert.equal(vocabEdit.shouldLearn, true);
assert.ok(vocabEdit.fallbackRule?.rule.includes("sessions"));

// 2. Clinical red-flag guardrails prevent learning unsafe medical claims.
const unsafeEdit = analyzeMessageEdit({
  channel: "email",
  aiDraft: "Thanks for reaching out about hyperbaric oxygen.",
  humanFinal: "Our chamber gives a guaranteed cure for diabetes and you can stop taking your medication.",
});
assert.equal(unsafeEdit.shouldLearn, false);
assert.equal(unsafeEdit.reason, "clinical_guardrail");

// 3. PII redaction strips emails and phone numbers before storage.
assert.equal(
  redactPii("Email me at john.doe@example.ie or call +353 87 123 4567"),
  "Email me at [email] or call [phone]",
);

// 4. Rule upsert reinforces duplicates instead of duplicating entries.
let store = normalizeEditLearningStore(EMPTY_EDIT_LEARNING_STORE);
const first = upsertLearnedRule(store, {
  scope: "whatsapp",
  rule: "Keep WhatsApp replies under two short sentences.",
  source: "ai_distilled",
});
store = first.store;
assert.equal(store.rules.length, 1);
assert.equal(store.rules[0].hits, 1);

const second = upsertLearnedRule(store, {
  scope: "whatsapp",
  rule: "Keep WhatsApp replies under two short sentences",
  source: "ai_distilled",
});
store = second.store;
assert.equal(store.rules.length, 1, "Near-identical rule should reinforce rather than duplicate");
assert.equal(store.rules[0].hits, 2);

// 5. Examples append with PII redaction and format cleanly into prompt sections.
store = appendEditExample(store, {
  channel: "whatsapp",
  aiDraft: "Kind regards, call us on +353 87 555 0101.",
  humanFinal: "Just reply here with Tuesday or Thursday!",
  learnedRuleId: first.ruleId,
}).store;
assert.equal(store.totalEditsLearned, 1);
assert.ok(!store.examples[0].aiDraft.includes("0101"), "Phone number redacted in stored example");

const promptWa = formatLearnedStylePrompt(store, "whatsapp");
assert.ok(promptWa.includes("=== LEARNED FROM THIS TEAM'S PAST EDITS"));
assert.ok(promptWa.includes("confirmed 2x"));
assert.ok(promptWa.includes("Just reply here with Tuesday or Thursday!"));

// Channel-scoped WhatsApp rules/examples don't pollute unrelated channels.
const promptReview = formatLearnedStylePrompt(store, "google_review");
assert.equal(promptReview, "");

// Disabled store emits nothing.
assert.equal(formatLearnedStylePrompt({ ...store, enabled: false }, "whatsapp"), "");

console.log("editLearningModel.test.ts: all checks passed.");
