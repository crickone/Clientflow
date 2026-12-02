// Run: npm test -- src/lib/platformImport/presets.test.ts
import assert from "node:assert/strict";

import {
  detectMigrationPlatform,
  MIGRATION_PLATFORMS,
  parsePlatformCsv,
  splitFullName,
} from "./presets";

assert.equal(MIGRATION_PLATFORMS.length, 4);

// 1. Name splitting
assert.deepEqual(splitFullName("Aoife O'Connor"), { firstName: "Aoife", lastName: "O'Connor" });
assert.deepEqual(splitFullName("Murphy, Sean"), { firstName: "Sean", lastName: "Murphy" });
assert.deepEqual(splitFullName("Madonna"), { firstName: "Madonna", lastName: "" });

// 2. Mindbody export parsing & detection
const mindbodyCsv = [
  "Client ID,First Name,Last Name,Email,Mobile Phone,Home Phone,Creation Date,Active Membership,Status,Red Alert,Notes",
  '1001,Aoife,Walsh,aoife@example.ie,087 111 2222,,12/03/2025,Unlimited Reformer,Active,Knee surgery 2024,"Prefers morning slots"',
  "1002,Declan,Byrne,declan@example.ie,,01 555 0100,2024-09-01,10 Class Pack,Cancelled,,",
  "1003,,NoName,bad-email,085 222 3333,,,,,,",
].join("\n");

const mb = parsePlatformCsv("mindbody", mindbodyCsv);
assert.equal(detectMigrationPlatform(mb.headers), "mindbody");
assert.equal(mb.totals.total, 3);
assert.equal(mb.totals.valid, 2);
assert.equal(mb.totals.invalid, 1);
assert.equal(mb.totals.withActiveMembership, 1);
assert.equal(mb.rows[0]!.phone, "087 111 2222");
assert.equal(mb.rows[0]!.joinDateIso, "2025-03-12");
assert.ok(mb.rows[0]!.medicalNotes?.includes("Alert: Knee surgery 2024"));
assert.equal(mb.rows[1]!.phone, "01 555 0100");
assert.equal(mb.rows[1]!.membershipActive, false);
assert.deepEqual(mb.distinctPlans, [{ name: "Unlimited Reformer", activeCount: 1 }]);

// 3. Glofox export parsing & detection
const glofoxCsv = [
  "First Name,Last Name,Email,Phone,Joined Date,Membership Name,Membership Status,Credits Remaining",
  "Niamh,Doyle,niamh@example.ie,+353861234567,2025-01-15,Gold Monthly,Active,8",
  "Cian,Kelly,cian@example.ie,+353861234568,2025-02-01,Gold Monthly,Active,12",
  "Liam,Ryan,liam@example.ie,+353861234569,2024-05-01,Off-Peak,Expired,0",
].join("\n");

const gf = parsePlatformCsv("glofox", glofoxCsv);
assert.equal(detectMigrationPlatform(gf.headers), "glofox");
assert.equal(gf.totals.valid, 3);
assert.equal(gf.totals.withActiveMembership, 2);
assert.deepEqual(gf.distinctPlans, [{ name: "Gold Monthly", activeCount: 2 }]);

// 4. Cliniko export parsing & medical alerts preservation
const clinikoCsv = [
  "First Name,Last Name,Email,Mobile,Created At,Medical Alerts,Patient Notes",
  "Orla,Brennan,orla@clinic.ie,087 999 0001,2024-11-20,Latex allergy,Post-marathon calf rehab",
].join("\n");

const cl = parsePlatformCsv("cliniko", clinikoCsv);
assert.equal(detectMigrationPlatform(cl.headers), "cliniko");
assert.equal(cl.totals.valid, 1);
assert.equal(cl.totals.withMedicalNotes, 1);
assert.equal(cl.rows[0]!.medicalNotes, "Alert: Latex allergy\nPost-marathon calf rehab");

// 5. TeamUp full-name export parsing & detection
const teamupCsv = [
  "Customer ID,Customer Name,Email,Phone,Joined,Membership,Membership Status",
  "tu_1,Conor O'Sullivan,conor@gym.ie,086 444 5555,14/06/2025,Strength Club,Active",
].join("\n");

const tu = parsePlatformCsv("teamup", teamupCsv);
assert.equal(detectMigrationPlatform(tu.headers), "teamup");
assert.equal(tu.rows[0]!.firstName, "Conor");
assert.equal(tu.rows[0]!.lastName, "O'Sullivan");
assert.equal(tu.rows[0]!.membershipActive, true);
assert.equal(tu.rows[0]!.membershipPlan, "Strength Club");

console.log("presets.test.ts: all checks passed.");
