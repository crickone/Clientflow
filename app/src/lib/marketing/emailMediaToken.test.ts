// Run: npm test -- src/lib/marketing/emailMediaToken.test.ts
import assert from "node:assert/strict";

import { emailMediaUrl, signEmailMediaToken, verifyEmailMediaToken } from "./emailMediaToken";

process.env.EMAIL_TOKEN_SECRET = "test-secret-for-email-media-unit";

const tok = signEmailMediaToken({ tenantId: 42, assetId: 109, width: 1200, graded: true });
assert.ok(tok, "token is signed");

const claim = verifyEmailMediaToken(tok!);
assert.deepEqual(claim, { tenantId: 42, assetId: 109, width: 1200, graded: true });

// Tampered signature or body must fail verification.
assert.equal(verifyEmailMediaToken(`${tok}x`), null, "tampered sig rejected");
const [body, sig] = tok!.split(".");
assert.equal(verifyEmailMediaToken(`${body!.slice(0, -2)}AA.${sig}`), null, "tampered body rejected");
assert.equal(verifyEmailMediaToken("not-a-token"), null, "malformed token rejected");

// URL helper supports both absolute (for real delivered emails) and relative (for in-app preview).
const abs = emailMediaUrl("https://app.adonisagent.ie/", { tenantId: 42, assetId: 109, width: 640, graded: false });
assert.ok(abs?.startsWith("https://app.adonisagent.ie/api/email-media/"));
const rel = emailMediaUrl(null, { tenantId: 42, assetId: 109, width: 640, graded: false });
assert.ok(rel?.startsWith("/api/email-media/"));

console.log("emailMediaToken.test.ts: all checks passed.");
