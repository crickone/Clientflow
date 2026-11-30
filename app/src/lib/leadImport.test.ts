// Run: npm test -- src/lib/leadImport.test.ts
//
// The lead-list import's pure parts:
//   - common lead-export headers (GoHighLevel, a Facebook lead form, a plain
//     spreadsheet) are matched to the right fields, and generic words
//     ("Name", "Last Activity", "Date of birth") only match exactly;
//   - a full name is split into first and last name; a first name column wins;
//   - a row needs an email or a phone, and a bad one is flagged;
//   - matching a field to a column takes it off any other column;
//   - the preview sorts rows as the import will: already a lead, already a
//     client, a household member with another first name as new, repeats in
//     the file, invalid rows;
//   - the server keeps only whole column numbers of lead fields; the file's
//     Source is a note line; imported sources are one rule; the request size
//     counts the JSON-encoded file.
import assert from "node:assert/strict";
import {
  cleanLeadMapping,
  fieldForColumn,
  importNotes,
  importPayloadBytes,
  isImportedLeadSource,
  leadRowDate,
  mapLeadRow,
  setColumnField,
  suggestLeadMapping,
  validateLeadRow,
  type LeadRow,
} from "./leadImport";
import { classifyLeadImportRows } from "./people/importPreview";

let n = 0;
const eq = <T>(a: T, b: T, name: string) => {
  assert.deepEqual(a, b, name);
  n++;
};

// ── header suggestions ──
{
  const ghl = suggestLeadMapping(["Contact Id", "First Name", "Last Name", "Phone", "Email", "Created", "Tags", "Source"]);
  eq([ghl.firstName, ghl.lastName, ghl.phone, ghl.email, ghl.dateAdded, ghl.source, ghl.fullName], [1, 2, 3, 4, 5, 7, undefined], "a GoHighLevel export");

  const fb = suggestLeadMapping(["id", "created_time", "ad_name", "campaign_name", "full_name", "email", "phone_number"]);
  eq([fb.dateAdded, fb.campaign, fb.fullName, fb.email, fb.phone], [1, 2, 4, 5, 6], "a Facebook lead form export: Ad name is the campaign");

  const sheet = suggestLeadMapping(["Name", "Mobile", "E-mail", "Campaign name", "Notes", "Therapy interest"]);
  eq([sheet.fullName, sheet.phone, sheet.email, sheet.campaign, sheet.notes, sheet.therapyInterest], [0, 1, 2, 3, 4, 5], "a spreadsheet: Name, Mobile, E-mail");

  const generic = suggestLeadMapping(["Full name", "Phone number", "Last Activity", "Date of birth", "Email address"]);
  eq([generic.fullName, generic.phone, generic.email], [0, 1, 4], "Full name, Phone number, Email address");
  eq([generic.lastName, generic.dateAdded], [undefined, undefined], "Last Activity is not a last name, Date of birth is not the date added");
}

// ── full name, first name, blanks ──
{
  const map = { fullName: 0, email: 1, phone: 2 };
  const r = mapLeadRow(["  Mary   van der Berg ", "mary@example.test", "n/a"], map);
  eq([r.firstName, r.lastName], ["Mary", "van der Berg"], "a full name is split at the first space");
  eq(r.phone, "", "a phone of n/a is no phone");
  const one = mapLeadRow(["Cher", "cher@example.test", ""], map);
  eq([one.firstName, one.lastName], ["Cher", ""], "a one-word name is a first name");
  const both = mapLeadRow(["Mary Byrne", "Maire", "", "maire@example.test"], { fullName: 0, firstName: 1, lastName: 2, email: 3 });
  eq([both.firstName, both.lastName], ["Maire", ""], "a first name column wins over the full name");
  eq(leadRowDate(mapLeadRow(["05/02/2026"], { dateAdded: 0 })), "2026-02-05", "Date added reads day first");
  eq(leadRowDate(mapLeadRow(["soon"], { dateAdded: 0 })), null, "a date that is not one is ignored");
}

// ── checks ──
{
  const row = (r: Partial<LeadRow>): LeadRow => ({ firstName: "", lastName: "", email: "", phone: "", campaign: "", source: "", therapyInterest: "", notes: "", dateAdded: "", ...r });
  eq(validateLeadRow(row({ firstName: "A" })).errors, ["No email or phone"], "no email or phone is invalid");
  eq(validateLeadRow(row({ email: "not-an-email" })).errors, ["Invalid email"], "a bad email is flagged");
  eq(validateLeadRow(row({ phone: "12" })).errors, ["Invalid phone"], "a short phone is flagged");
  eq(validateLeadRow(row({ phone: "call me" })).errors, ["Invalid phone"], "words in the phone are flagged");
  eq(validateLeadRow(row({ phone: "000 000 0000" })).errors, ["Invalid phone"], "a filler phone is flagged");
  eq(validateLeadRow(row({ phone: "087 000 0061" })).ok, true, "a phone alone is enough");
  eq(validateLeadRow(row({ email: "a@example.test" })).ok, true, "an email alone is enough");
}

// ── one field per column ──
{
  let m = setColumnField({}, 0, "email");
  m = setColumnField(m, 2, "email");
  eq([fieldForColumn(m, 0), fieldForColumn(m, 2)], [null, "email"], "matching Email to another column skips the first");
  m = setColumnField(m, 2, null);
  eq(m, {}, "Skip clears the column");
}

// ── preview ──
{
  const row = (r: Partial<LeadRow>): LeadRow => ({ firstName: "", lastName: "", email: "", phone: "", campaign: "", source: "", therapyInterest: "", notes: "", dateAdded: "", ...r });
  const statuses = classifyLeadImportRows(
    [
      row({ firstName: "Cath", email: "CATH@example.test" }),
      row({ firstName: "Tom", email: "cath@example.test" }),
      row({ firstName: "Ruth", email: "ruth.client@example.test" }),
      row({ firstName: "New", phone: "087 000 0062" }),
      row({ firstName: "New", phone: "0870000062", email: "new@example.test" }),
      row({ firstName: "Nobody" }),
      row({ firstName: "Tom", email: "cath@example.test" }),
    ],
    [{ firstName: "Catherine", lastName: "Testperson", email: "cath@example.test", phone: null }],
    [{ firstName: "Ruth", email: "ruth.client@example.test", phone: null }],
  );
  eq(statuses, ["lead", "new", "client", "new", "repeat", "invalid", "repeat"], "lead, household member, client, new, repeat, invalid");
}

// ── checks the server makes ──
{
  eq(cleanLeadMapping({ email: 1, phone: 3, firstName: 0 }, 3), { email: 1, firstName: 0 }, "a column past the file's last is dropped");
  eq(cleanLeadMapping({ email: 1.5, phone: -1, notes: "2", campaign: null }, 3), {}, "only whole, non-negative numbers");
  eq(cleanLeadMapping({ bogus: 0, __proto__: { email: 0 }, email: 2 }, 3), { email: 2 }, "only lead fields");
  eq(cleanLeadMapping(null, 3), {}, "no mapping");
  eq(importNotes({ notes: "Asked about saunas", source: "gohighlevel" }), "Asked about saunas\nSource: gohighlevel", "the file's Source is a note line");
  eq(importNotes({ notes: "", source: "" }), "", "nothing to note");
  eq([isImportedLeadSource("import"), isImportedLeadSource("gohighlevel"), isImportedLeadSource("website"), isImportedLeadSource(null)], [true, true, false, false], "imported sources");
  const text = 'a,"b ""quoted"""\nc,d';
  eq(importPayloadBytes(text) > text.length, true, "quotes and line breaks count twice once JSON-encoded");
  eq(importPayloadBytes("é") - importPayloadBytes("e"), 1, "UTF-8 bytes, not characters");
}

console.log(`lead import: ${n} checks passed.`);
