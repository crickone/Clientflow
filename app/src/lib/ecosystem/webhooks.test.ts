// Run: npm test -- src/lib/ecosystem/webhooks.test.ts
import assert from "node:assert/strict";

import {
  buildWebhookEnvelope,
  signWebhookPayload,
  validateWebhookUrl,
  verifyWebhookSignature,
} from "./webhooks";

const env = buildWebhookEnvelope({
  type: "booking.created",
  tenantId: 9,
  data: { appointmentId: 44, date: "2026-12-03" },
  nowMs: 1_700_000_000_000,
});
assert.match(env.id, /^evt_/);
assert.equal(env.createdAt, 1_700_000_000);

const body = JSON.stringify(env);
const sig = signWebhookPayload(body, "whsec_demo", 1_700_000_000);
assert.equal(verifyWebhookSignature(body, sig, "whsec_demo", 1_700_000_020), true);
assert.equal(verifyWebhookSignature(body + " ", sig, "whsec_demo", 1_700_000_020), false);
assert.equal(verifyWebhookSignature(body, sig, "whsec_wrong", 1_700_000_020), false);
// Stale replay rejected (> 300s)
assert.equal(verifyWebhookSignature(body, sig, "whsec_demo", 1_700_001_000), false);

// SSRF protection
assert.equal(validateWebhookUrl("https://hooks.partner.com/adonis").ok, true);
assert.equal(validateWebhookUrl("http://hooks.partner.com/adonis").ok, false);
assert.equal(validateWebhookUrl("https://127.0.0.1/steal").ok, false);
assert.equal(validateWebhookUrl("https://169.254.169.254/latest/meta-data").ok, false);
assert.equal(validateWebhookUrl("https://10.0.0.5/internal").ok, false);
assert.equal(validateWebhookUrl("https://localhost:3000/api").ok, false);

console.log("webhooks.test.ts: all checks passed.");
