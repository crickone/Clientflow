// Run: npm test -- src/lib/voice/streamToken.test.ts
import assert from "node:assert/strict";

import { createVoiceStreamToken, verifyVoiceStreamToken } from "./streamToken";

const secret = "test-stream-secret-0123456789";

const tok = createVoiceStreamToken(
  { tenantId: 7, callId: 42, callSid: "CA123", direction: "outbound" },
  secret,
);
const parsed = verifyVoiceStreamToken(tok, secret);
assert.ok(parsed);
assert.equal(parsed.tenantId, 7);
assert.equal(parsed.callId, 42);
assert.equal(parsed.callSid, "CA123");
assert.equal(parsed.direction, "outbound");

// Tampered token rejected.
assert.equal(verifyVoiceStreamToken(tok + "x", secret), null);
assert.equal(verifyVoiceStreamToken(tok, "wrong-secret"), null);

// Expired token rejected.
const expired = createVoiceStreamToken(
  { tenantId: 7, callId: 42, direction: "inbound", ttlMs: -1000 },
  secret,
);
assert.equal(verifyVoiceStreamToken(expired, secret), null);

console.log("streamToken.test.ts: all checks passed.");
