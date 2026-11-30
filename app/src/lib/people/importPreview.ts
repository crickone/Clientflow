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
