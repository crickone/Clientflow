// Run: npm test -- src/lib/adonis/morningBriefModel.test.ts
import assert from "node:assert/strict";

import {
  formatMorningBriefMessage,
  morningBriefDueDate,
} from "./morningBriefModel";

// 1. Before 07:30 Dublin (winter = UTC): not due yet.
const early = Date.parse("2026-12-02T07:15:00Z");
assert.equal(
  morningBriefDueDate({ nowMs: early, timeZone: "Europe/Dublin", sendTimeHm: "07:30", lastSentDate: null }),
  null,
);

// 2. At 07:35 Dublin: due once.
const due = Date.parse("2026-12-02T07:35:00Z");
assert.equal(
  morningBriefDueDate({ nowMs: due, timeZone: "Europe/Dublin", sendTimeHm: "07:30", lastSentDate: null }),
  "2026-12-02",
);

// 3. Already sent today -> null (idempotent).
assert.equal(
  morningBriefDueDate({ nowMs: due, timeZone: "Europe/Dublin", sendTimeHm: "07:30", lastSentDate: "2026-12-02" }),
  null,
);

// 4. Sent yesterday -> due today.
assert.equal(
  morningBriefDueDate({ nowMs: due, timeZone: "Europe/Dublin", sendTimeHm: "07:30", lastSentDate: "2026-12-01" }),
  "2026-12-02",
);

// 5. Formatting includes key operational numbers and cockpit URL cleanly without emojis.
const text = formatMorningBriefMessage({
  businessName: "Optimal Health",
  dateIso: "2026-12-02",
  counts: { leadsWaiting: 4, draftsToApprove: 2, salesCents: 124500, salesCount: 5 },
  bookedToday: 11,
  openSlotsToday: 3,
  cockpitUrl: "https://app.adonisagent.ie/adonis",
});
assert.ok(text.includes("Optimal Health (2026-12-02)"));
assert.ok(text.includes("4 leads waiting for a reply, 2 drafts waiting for approval"));
assert.ok(text.includes("11 booked, 3 open slots"));
assert.ok(text.includes("€1,245 (5 orders)"));
assert.ok(text.includes("https://app.adonisagent.ie/adonis"));

console.log("morningBriefModel.test.ts: all checks passed.");
