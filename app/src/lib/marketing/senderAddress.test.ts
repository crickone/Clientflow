// Run: npm test -- src/lib/marketing/senderAddress.test.ts
import assert from "node:assert/strict";

import {
  isFromAddressOnDomain,
  marketingFromEmailForDomain,
  resolveMarketingReplyTo,
} from "./senderAddress";

// 1. Subdomain mapping preserves local part and keeps already-matching addresses untouched.
assert.equal(
  marketingFromEmailForDomain("info@optimalhealthatinspire.ie", "mg.optimalhealthatinspire.ie"),
  "info@mg.optimalhealthatinspire.ie",
);
assert.equal(
  marketingFromEmailForDomain("hello@mg.optimalhealthatinspire.ie", "mg.optimalhealthatinspire.ie"),
  "hello@mg.optimalhealthatinspire.ie",
);
assert.equal(
  marketingFromEmailForDomain("", "mg.optimalhealthatinspire.ie"),
  "info@mg.optimalhealthatinspire.ie",
);
assert.equal(
  marketingFromEmailForDomain("info@optimalhealthatinspire.ie", null),
  "info@optimalhealthatinspire.ie",
);

// 2. Domain check matches exact sending domain case-insensitively.
assert.equal(isFromAddressOnDomain("Info@MG.OptimalHealthAtInspire.ie", "mg.optimalhealthatinspire.ie"), true);
assert.equal(isFromAddressOnDomain("info@optimalhealthatinspire.ie", "mg.optimalhealthatinspire.ie"), false);
assert.equal(isFromAddressOnDomain("not-an-email", "mg.optimalhealthatinspire.ie"), false);

// 3. Reply-To routes replies to the business inbox when distinct from From.
assert.equal(
  resolveMarketingReplyTo(
    { fromEmail: "info@optimalhealthatinspire.ie", replyTo: "info@optimalhealthatinspire.ie" },
    "info@mg.optimalhealthatinspire.ie",
  ),
  "info@optimalhealthatinspire.ie",
);
assert.equal(
  resolveMarketingReplyTo(
    { fromEmail: "info@optimalhealthatinspire.ie", replyTo: "" },
    "info@mg.optimalhealthatinspire.ie",
  ),
  "info@optimalhealthatinspire.ie",
);
assert.equal(
  resolveMarketingReplyTo(
    { fromEmail: "info@mg.optimalhealthatinspire.ie", replyTo: "" },
    "info@mg.optimalhealthatinspire.ie",
  ),
  null,
);

console.log("senderAddress.test.ts: all checks passed.");
