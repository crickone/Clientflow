/**
 * The member-import wizard's preview: what the import (app/clients/import/
 * actions.ts) will do with each row, decided by the same rule (personIndex,
 * samePersonModel.ts: a shared email or phone AND a compatible first name).
 *   - "existing": the same person as a client already here; the import fills
 *     that client's empty fields;
 *   - "repeat": the same person as an earlier row in this file;
 *   - "new": nobody here is this person, including someone who shares an
 *     email or phone with a client but has another first name;
 *   - "invalid": the import skips it (validateRow).
 *
 * Pure: no DB, so it runs in the browser and under the plain test runner.
 */
import { dedupeKey, validateRow, type MappedRow } from "@/lib/memberImport";
import { validateLeadRow, type LeadRow } from "@/lib/leadImport";
import { emailKey, firstNameKey, isBlankValue, personIndex, personPhoneKey } from "./samePersonModel";

export type ImportRowStatus = "new" | "existing" | "repeat" | "invalid";

export interface ExistingPerson {
  firstName: string | null;
  email: string | null;
  phone: string | null;
}

type Indexed = ExistingPerson & { id: number };

export function classifyImportRows(rows: readonly MappedRow[], existing: readonly ExistingPerson[]): ImportRowStatus[] {
  // Ids in the order the import sees them: clients by id, then rows as they are added.
  const index = personIndex<Indexed>(existing.map((p, i) => ({ id: i, firstName: p.firstName, email: p.email, phone: p.phone })));
  const fromFile = new Set<number>();
  let nextId = existing.length;
  return rows.map((m) => {
    if (!validateRow(m).ok) return "invalid";
    const key = dedupeKey(m);
    // As the import writes it: no first name -> the last name, else "Member".
    const firstName = m.firstName || m.lastName || "Member";
    const same = index.find({ firstName: m.firstName || null, email: key.email, phone: m.phone });
    if (same) {
      // The import fills the client's empty name, email and phone; later rows match on them too.
      // A row with no first name fills contact details only (app/clients/import/actions.ts).
      index.replace({
        ...same,
        firstName: m.firstName && !firstNameKey(same.firstName) && firstNameKey(firstName) ? firstName : same.firstName,
        email: emailKey(same.email) ? same.email : key.email,
        // As clientBlanks: a placeholder phone ("—", "n/a") is empty and takes the row's.
        phone: !personPhoneKey(same.phone) && isBlankValue(same.phone) && !isBlankValue(m.phone) ? m.phone : same.phone,
      });
      return fromFile.has(same.id) ? "repeat" : "existing";
    }
    const id = nextId++;
    fromFile.add(id);
    index.add({ id, firstName, email: key.email, phone: m.phone || null });
    return "new";
  });
}

// ── the lead-list import ──────────────────────────────────────────────────────

export type LeadImportRowStatus = "new" | "lead" | "client" | "repeat" | "invalid";

export interface ExistingLeadPerson extends ExistingPerson {
  lastName?: string | null;
}

/**
 * The lead-list import's preview, by the import's own rule
 * (lib/leads/importList.ts, the same personIndex over leads then clients):
 *   - "lead": the same person as a lead already here; the import fills that
 *     lead's empty fields and leaves the card where it is;
 *   - "client": no lead, but the same person as a client; the import adds a
 *     lead linked to that client;
 *   - "repeat": the same person as an earlier row in this file; anything it
 *     adds goes on that row's lead, and the import counts it as a repeat
 *     too (LeadImportResult.repeats), whether or not it added anything;
 *   - "new": nobody here is this person;
 *   - "invalid": the import skips it (validateLeadRow).
 * `existingLeads` and `existingClients` in id order, as the import loads them.
 */
export function classifyLeadImportRows(
  rows: readonly LeadRow[],
  existingLeads: readonly ExistingLeadPerson[],
  existingClients: readonly ExistingPerson[],
): LeadImportRowStatus[] {
  type L = ExistingLeadPerson & { id: number };
  const leadIdx = personIndex<L>(existingLeads.map((p, i) => ({ id: i, firstName: p.firstName, lastName: p.lastName ?? null, email: p.email, phone: p.phone })));
  const clientIdx = personIndex<Indexed>(existingClients.map((p, i) => ({ id: i, firstName: p.firstName, email: p.email, phone: p.phone })));
  const fromFile = new Set<number>();
  let nextId = existingLeads.length;
  return rows.map((r) => {
    if (!validateLeadRow(r).ok) return "invalid";
    const want = { firstName: r.firstName || null, email: r.email, phone: r.phone };
    const same = leadIdx.find(want);
    if (same) {
      // As fillLeadContact: the name goes in as a pair on a lead with none; an empty email or phone takes the row's.
      const noName = !(same.firstName ?? "").trim() && !(same.lastName ?? "").trim();
      leadIdx.replace({
        ...same,
        firstName: noName && r.firstName ? r.firstName : same.firstName,
        lastName: noName && r.firstName ? r.lastName || null : same.lastName,
        email: (same.email ?? "").trim() ? same.email : r.email || null,
        phone: (same.phone ?? "").trim() ? same.phone : r.phone || null,
      });
      return fromFile.has(same.id) ? "repeat" : "lead";
    }
    const id = nextId++;
    fromFile.add(id);
    leadIdx.add({ id, firstName: r.firstName || null, lastName: r.lastName || null, email: r.email || null, phone: r.phone || null });
    return clientIdx.find(want) ? "client" : "new";
  });
}
