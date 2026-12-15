// Run: npm test -- src/lib/customFields/model.test.ts
import assert from "node:assert/strict";

import {
  cleanCustomFieldValue,
  humanizeFieldLabel,
  isLikelySensitiveField,
  normalizeFieldKey,
  shouldOverwriteValue,
} from "./model";

assert.equal(normalizeFieldKey("Pain Scale"), "pain_scale");
assert.equal(
  normalizeFieldKey("Any medical issues we should know about? "),
  "any_medical_issues_we_should_know_about",
);
assert.equal(normalizeFieldKey("how_did_you_hear_about_us?"), "how_did_you_hear_about_us");
assert.equal(normalizeFieldKey("  "), "");

assert.equal(humanizeFieldLabel("Pain Scale"), "Pain Scale");
assert.equal(
  humanizeFieldLabel("Any medical issues we should know about? "),
  "Any medical issues we should know about?",
);
assert.equal(humanizeFieldLabel("pain_scale"), "Pain scale");
assert.equal(humanizeFieldLabel("how_did_you_hear_about_us?"), "How did you hear about us?");

assert.equal(cleanCustomFieldValue("  3 "), "3");
assert.equal(cleanCustomFieldValue("If YES, please let us know."), null);
assert.equal(cleanCustomFieldValue("Type here"), null);
assert.equal(cleanCustomFieldValue("N/A"), null);
assert.equal(cleanCustomFieldValue("—"), null);
assert.equal(cleanCustomFieldValue("parcinsons disease"), "parcinsons disease");
assert.equal(cleanCustomFieldValue("line 1\r\n  line 2  "), "line 1\nline 2");

assert.equal(isLikelySensitiveField("Any medical issues we should know about?"), true);
assert.equal(isLikelySensitiveField("medications_list"), true);
assert.equal(isLikelySensitiveField("known_allergies"), true);
assert.equal(isLikelySensitiveField("Pain Scale"), false);
assert.equal(isLikelySensitiveField("Reason for treatment"), false);
assert.equal(isLikelySensitiveField("How did you hear about us?"), false);
assert.equal(isLikelySensitiveField("Source"), false);

assert.equal(shouldOverwriteValue(null, "import"), true);
assert.equal(shouldOverwriteValue("import", "import"), false);
assert.equal(shouldOverwriteValue("import", "lead_copy"), false);
assert.equal(shouldOverwriteValue("import", "facebook"), true);
assert.equal(shouldOverwriteValue("facebook", "facebook"), true);
assert.equal(shouldOverwriteValue("manual", "facebook"), false);
assert.equal(shouldOverwriteValue("manual", "import"), false);
assert.equal(shouldOverwriteValue("facebook", "manual"), true);

console.log("customFields/model.test.ts: all assertions passed");
