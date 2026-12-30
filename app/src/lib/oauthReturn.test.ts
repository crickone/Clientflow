// Run: npm test -- src/lib/oauthReturn.test.ts
import assert from "node:assert/strict";

import { sanitizeOAuthReturnTo } from "./oauthReturn";

// Allowed internal destinations
assert.equal(sanitizeOAuthReturnTo("/onboarding"), "/onboarding");
assert.equal(sanitizeOAuthReturnTo("/onboarding?step=tools"), "/onboarding?step=tools");
assert.equal(sanitizeOAuthReturnTo("/settings/connections"), "/settings/connections");
assert.equal(sanitizeOAuthReturnTo("/settings"), "/settings");

// Rejected open redirects, traversal, unknown paths
assert.equal(sanitizeOAuthReturnTo(null), null);
assert.equal(sanitizeOAuthReturnTo(""), null);
assert.equal(sanitizeOAuthReturnTo("https://evil.example/onboarding"), null);
assert.equal(sanitizeOAuthReturnTo("//evil.example/onboarding"), null);
assert.equal(sanitizeOAuthReturnTo("/onboarding?step=evil"), null);
assert.equal(sanitizeOAuthReturnTo("/clients/1"), null);
assert.equal(sanitizeOAuthReturnTo("/\\evil.com"), null);

console.log("oauthReturn.test.ts: all checks passed.");
