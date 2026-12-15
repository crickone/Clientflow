// Run: npm test -- src/lib/customFields/store.test.ts
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  return realLoad.call(this, request, ...rest);
};

const req = createRequire(import.meta.url);
const Database = req("better-sqlite3");
const { drizzle } = req("drizzle-orm/better-sqlite3");
const schema = req("../db/schema");
const { ensureTenantTables } = req("../db/tenant");
const store = req("./store") as typeof import("./store");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cf-store-test-"));
const sqlite = new Database(path.join(tmpDir, "tenant.db"));
ensureTenantTables(sqlite);
const tdb = drizzle(sqlite, { schema });

try {
  // 1. Auto-create fields from FB lead answers, skip placeholders, auto-flag medical field
  const lead = tdb
    .insert(schema.leads)
    .values({
      source: "facebook",
      firstName: "Abbie",
      lastName: "Moloney",
      email: "abbie@example.com",
      phone: "+353873362655",
      status: "new",
    })
    .returning()
    .get();

  const savedLead = store.saveEntityCustomFieldMap(
    "lead",
    lead.id,
    {
      pain_scale: "3",
      "Any medical issues we should know about? ": "If YES, please let us know.",
      reason_for_treatment: "massage and infra",
      how_did_you_hear_about_us: "Facebook",
    },
    "facebook",
    tdb,
  );
  assert.equal(savedLead, 3, "placeholder medical answer should be skipped");

  // Now save a real medical answer on a second lead
  const lead2 = tdb
    .insert(schema.leads)
    .values({
      source: "facebook",
      firstName: "Abigail",
      lastName: "Briselden",
      email: "abigail@example.com",
      phone: "+353857687220",
      status: "new",
    })
    .returning()
    .get();

  store.saveEntityCustomFields(
    "lead",
    lead2.id,
    [
      { keyOrLabel: "Pain Scale", value: "0" },
      { keyOrLabel: "Any medical issues we should know about? ", value: "parkinsons disease" },
      { keyOrLabel: "Reason for treatment", value: "stiffness right side" },
    ],
    "import",
    tdb,
  );

  // Confirm deduplicated field definitions (pain_scale & reason_for_treatment reused!)
  const defs = store.listCustomFields({ includeArchived: true }, tdb);
  assert.equal(defs.length, 4, "should have 4 distinct custom fields, not duplicates");
  const medField = defs.find((d) => d.key === "any_medical_issues_we_should_know_about");
  assert.ok(medField, "medical field created");
  assert.equal(medField.sensitive, true, "medical field auto-flagged sensitive");
  const painField = defs.find((d) => d.key === "pain_scale");
  assert.equal(painField?.sensitive, false, "pain scale is not sensitive");

  // 2. Copy lead2 fields to client and check AI-safe projection
  const client = tdb
    .insert(schema.clients)
    .values({
      firstName: "Abigail",
      lastName: "Briselden",
      email: "abigail@example.com",
      phone: "+353857687220",
    })
    .returning()
    .get();

  const copied = store.copyLeadCustomFieldsToClient(lead2.id, client.id, "lead_copy", tdb);
  assert.equal(copied, 3);

  const allClientFields = store.getEntityCustomFields("client", client.id, { includeSensitive: true }, tdb);
  assert.equal(allClientFields.length, 3);

  const publicFields = store.getPublicClientCustomFields(client.id, tdb);
  assert.equal(Object.keys(publicFields).length, 2, "sensitive medical field excluded from AI");
  assert.ok(!Object.values(publicFields).includes("parkinsons disease"));

  // 3. Manual edit wins over subsequent FB form update
  store.setEntityCustomFieldValuesById(
    "client",
    client.id,
    [{ fieldId: painField!.id, value: "6 (updated at desk)" }],
    tdb,
  );
  store.saveEntityCustomFieldMap("client", client.id, { pain_scale: "2" }, "facebook", tdb);
  const afterFb = store.getEntityCustomFields("client", client.id, {}, tdb);
  assert.equal(
    afterFb.find((f) => f.key === "pain_scale")?.value,
    "6 (updated at desk)",
    "manual edit must not be overwritten by facebook form",
  );

  // 4. Clearing a field via manual edit deletes the value
  store.setEntityCustomFieldValuesById("client", client.id, [{ fieldId: painField!.id, value: "" }], tdb);
  const afterClear = store.getEntityCustomFields("client", client.id, {}, tdb);
  assert.equal(afterClear.find((f) => f.key === "pain_scale"), undefined);

  // 5. Same person guard: a household member sharing email/phone with a DIFFERENT first name
  //    must NOT bleed lead custom fields onto the other person's client profile, while the
  //    same person's unlinked lead (even with local vs E.164 phone format) DOES merge.
  const partnerLead = tdb
    .insert(schema.leads)
    .values({
      source: "facebook",
      firstName: "Marcus",
      lastName: "Briselden",
      email: "abigail@example.com",
      phone: "0857687220",
      status: "new",
    })
    .returning()
    .get();
  store.saveEntityCustomFieldMap(
    "lead",
    partnerLead.id,
    { partner_only_note: "marcus private knee note" },
    "facebook",
    tdb,
  );
  const abigailSameLead = tdb
    .insert(schema.leads)
    .values({
      source: "facebook",
      firstName: "Abigail",
      lastName: "Briselden",
      email: null,
      phone: "085 768 7220",
      status: "new",
    })
    .returning()
    .get();
  store.saveEntityCustomFieldMap(
    "lead",
    abigailSameLead.id,
    { preferred_time: "mornings" },
    "facebook",
    tdb,
  );
  const merged = store.getClientCustomFieldsWithLeads(client.id, { includeSensitive: true }, tdb);
  assert.equal(
    merged.find((f) => f.key === "partner_only_note"),
    undefined,
    "different-first-name household member lead must not bleed into client custom fields",
  );
  assert.equal(
    merged.find((f) => f.key === "preferred_time")?.value,
    "mornings",
    "same-person unlinked lead matched via normalized phone merges cleanly",
  );

  console.log("customFields/store.test.ts: all assertions passed");
} finally {
  sqlite.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
