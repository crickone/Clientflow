// Run: npm test -- src/lib/ads/listFigures.test.ts
//
// The "Built in AdonisAgent" cards showed the cached lifetime figures from
// ad_campaigns.insights (refreshed only when the campaign page was opened)
// under the live account table. The cards now take the live row for the same
// Meta campaign id, and fall back to the cache with its time. Ad set figures
// on the campaign page match on the Meta ad set id, not the name.
import assert from "node:assert/strict";

import { adSetFigures, cardFigures } from "./listFigures";

const cachedAt = new Date("2026-11-20T10:00:00Z");
const cached = { spend: 40, results: 4, resultLabel: "Leads" };

// Live row wins, no "as of".
assert.deepEqual(cardFigures(cached, cachedAt, { spend: 75.5, results: 9, resultLabel: "Leads" }), { spend: 75.5, results: 9, resultLabel: "Leads", asOf: null });

// No live row: the cached figures with their time.
assert.deepEqual(cardFigures(cached, cachedAt, null), { spend: 40, results: 4, resultLabel: "Leads", asOf: cachedAt });

// Cached figures without a time: no "as of".
assert.deepEqual(cardFigures(cached, null, null), { spend: 40, results: 4, resultLabel: "Leads", asOf: null });

// Nothing at all: blanks.
assert.deepEqual(cardFigures(null, null, null), { spend: null, results: null, resultLabel: null, asOf: null });

// Live row for a campaign never refreshed here.
assert.deepEqual(cardFigures(null, null, { spend: 0, results: 0, resultLabel: "Link clicks" }), { spend: 0, results: 0, resultLabel: "Link clicks", asOf: null });

// Ad sets: matched on id; a renamed set still gets its figures, a same-named one does not borrow them.
const insights = {
  adSets: [
    { adSetId: "111", name: "Old name", spend: 12, results: 2 },
    { adSetId: "222", name: "Women 30-55", spend: 30, results: 5 },
  ],
};
assert.deepEqual(adSetFigures(insights, "111"), { adSetId: "111", name: "Old name", spend: 12, results: 2 });
assert.equal(adSetFigures(insights, "333"), null);
assert.equal(adSetFigures(insights, null), null);
assert.equal(adSetFigures(null, "111"), null);
// An empty id from Meta never matches a set with no id.
assert.equal(adSetFigures({ adSets: [{ adSetId: "", name: "x", spend: 1, results: 0 }] }, ""), null);

console.log("listFigures: ok");
