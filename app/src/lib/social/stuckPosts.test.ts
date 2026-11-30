// Run: npm test -- src/lib/social/stuckPosts.test.ts
//
// A scheduled post is set to "posting" before it goes to Meta. If the
// process restarts mid-post it stayed "posting" for good: the ticker only
// picks "scheduled". Now a post in "posting" for over 15 minutes is failed
// with "Interrupted, try again".
import assert from "node:assert/strict";

import { INTERRUPTED_MESSAGE, isStuckPosting, STUCK_POSTING_MS } from "./stuckPosts";

const NOW = 1_000_000_000_000;
const at = (ms: number) => new Date(NOW - ms);
const MIN = 60_000;

assert.equal(STUCK_POSTING_MS, 15 * MIN);
assert.equal(INTERRUPTED_MESSAGE, "Interrupted, try again");

assert.equal(isStuckPosting({ status: "posting", lastAttemptAt: at(16 * MIN), scheduledFor: at(20 * MIN) }, NOW), true, "posting for 16 minutes is stuck");
assert.equal(isStuckPosting({ status: "posting", lastAttemptAt: at(15 * MIN), scheduledFor: at(20 * MIN) }, NOW), false, "exactly 15 minutes is not yet over");
assert.equal(isStuckPosting({ status: "posting", lastAttemptAt: at(2 * MIN), scheduledFor: at(60 * MIN) }, NOW), false, "a post still going out is left alone");
assert.equal(isStuckPosting({ status: "scheduled", lastAttemptAt: at(60 * MIN), scheduledFor: at(60 * MIN) }, NOW), false, "only posting rows");
assert.equal(isStuckPosting({ status: "failed", lastAttemptAt: at(60 * MIN), scheduledFor: at(60 * MIN) }, NOW), false);
// No attempt time on the row: the booked time stands in for it.
assert.equal(isStuckPosting({ status: "posting", lastAttemptAt: null, scheduledFor: at(30 * MIN) }, NOW), true);
assert.equal(isStuckPosting({ status: "posting", lastAttemptAt: null, scheduledFor: at(5 * MIN) }, NOW), false);

console.log("stuckPosts: ok");
