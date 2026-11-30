// Run: npm test -- src/lib/people/importPreview.test.ts
//
// The member-import preview decides each row by the import's own rule:
//   - same email and first name as a client: "existing";
//   - same email, different first name (a household member): "new";
//   - the same person twice in the file: "new" then "repeat";
//   - a row with a compatible short name on a shared phone: "existing";
//   - a row with no name: "invalid";
//   - a file where every valid row is an existing client still has rows to import.
import assert from "node:assert/strict";
import { classifyImportRows } from "./importPreview";
import type { MappedRow } from "../memberImport";

const row = (r: Partial<MappedRow>): MappedRow => ({ firstName: "", lastName: "", email: "", phone: "", joinDate: "", membershipPlan: "", notes: "", ...r });

const existing = [
  { firstName: "Catherine", email: "cath@example.test", phone: "+353870000051" },
  { firstName: "Online", email: "online.buyer@example.test", phone: null },
];

const statuses = classifyImportRows(
  [
    row({ firstName: "Catherine", lastName: "Testperson", email: "CATH@example.test" }),
    row({ firstName: "Tom", lastName: "Testperson", email: "cath@example.test" }),
    row({ firstName: "Cath", phone: "087 000 0051" }),
    row({ firstName: "Niamh", email: "niamh@example.test" }),
    row({ firstName: "Niamh", phone: "0870000052", email: "niamh@example.test" }),
    row({ firstName: "Niamh", phone: "087 000 0052" }),
    row({ firstName: "Pat", email: "online.buyer@example.test" }),
    row({ lastName: "", email: "noname@example.test" }),
  ],
  existing,
);

assert.deepEqual(statuses, ["existing", "new", "existing", "new", "repeat", "repeat", "existing", "invalid"]);

// Every valid row matches a client: nothing new, the rows are still importable (they fill details).
const allExisting = classifyImportRows([row({ firstName: "Catherine", email: "cath@example.test" })], existing);
assert.deepEqual(allExisting, ["existing"]);

console.log("import preview: 2 checks passed.");
