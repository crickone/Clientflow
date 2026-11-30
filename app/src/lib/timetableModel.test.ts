// Run: npm test -- src/lib/timetableModel.test.ts
import assert from "node:assert/strict";

import { memberCanSeeClass } from "./timetableModel";

assert.equal(memberCanSeeClass("public"), true);
assert.equal(memberCanSeeClass("clients"), true);
assert.equal(memberCanSeeClass("private"), false);

console.log("timetableModel.test.ts: ok");
