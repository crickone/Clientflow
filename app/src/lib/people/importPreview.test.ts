// Run: npm test -- src/lib/people/importPreview.test.ts
//
// The member-import preview decides each row by the import's own rule:
//   - same email and first name as a client: "existing";
//   - same email, different first name (a household member): "new";
//   - the same person twice in the file: "new" then "repeat";
//   - a row with a compatible short name on a shared phone: "existing";
//   - a row with no name: "invalid";
//   - a file where every valid row is an existing client still has rows to import;
//   - a client's placeholder phone ("—", "n/a") is empty and takes the row's;
//   - 5,000 rows against 5,000 clients are classified in well under a second.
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

// A placeholder phone is empty: the row's phone is filled, and a later row matches on it.
const placeholder = classifyImportRows(
  [row({ firstName: "Dara", email: "dara@example.test", phone: "087 000 0053" }), row({ firstName: "Dara", phone: "+353870000053" })],
  [{ firstName: "Dara", email: "dara@example.test", phone: "n/a" }],
);
assert.deepEqual(placeholder, ["existing", "existing"]);

// Linear: every row matches (and fills) a client.
const many = 5000;
const clients = Array.from({ length: many }, (_, i) => ({ firstName: `Person${i}`, email: `p${i}@example.test`, phone: null }));
const rows = Array.from({ length: many }, (_, i) => row({ firstName: `Person${i}`, email: `p${i}@example.test`, phone: `08${String(10000000 + i)}` }));
const t0 = performance.now();
const bulk = classifyImportRows(rows, clients);
const ms = performance.now() - t0;
assert.ok(bulk.every((st) => st === "existing"), "every row is an existing client");
assert.ok(ms < 500, `5,000 rows against 5,000 clients in ${Math.round(ms)} ms`);

console.log("import preview: 5 checks passed.");
