"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";

import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { clientMemberships, membershipPlans } from "@/lib/db/schema";
import { addInterval } from "@/lib/memberships";
import { logActivity } from "@/lib/queries";
import { clientIndex, fillClientBlanks, insertClient } from "@/lib/people/clients";
import { saveEntityCustomFields } from "@/lib/customFields/store";
import {
  dedupeKey,
  MAX_IMPORT_ROWS,
  mapRow,
  normalizeDate,
  parseCsv,
  validateRow,
  type ColumnMapping,
  type CustomFieldColumnMapping,
} from "@/lib/memberImport";

export interface ImportResult {
  ok: true;
  inserted: number;
  duplicates: number;
  invalid: number;
  updated: number;
  membershipsLinked: number;
  customFieldsSaved: number;
}

const MAX_ROWS = MAX_IMPORT_ROWS;
/** Rows per transaction. */
const IMPORT_CHUNK = 500;

/**
 * Import members from a mapped CSV into the CURRENT tenant's clients table.
 * Tenant scoping is implicit and correct: this is an authed admin request, so
 * the `db` proxy resolves to the admin's active tenant. Re-parses + re-validates
 * + re-dedupes server-side (never trusts the client preview). A row that is the
 * same person as an existing client, or an earlier row in this file (lib/people:
 * same email or phone AND a compatible first name), fills that client's empty
 * fields instead of adding a second record.
 */
export async function importMembersAction(input: {
  csvText: string;
  mapping: ColumnMapping;
  createMemberships: boolean;
  customFields?: CustomFieldColumnMapping[];
}): Promise<ImportResult | { ok: false; error: string }> {
  await requireAdmin();

  const csvText = String(input?.csvText ?? "");
  const mapping = (input?.mapping ?? {}) as ColumnMapping;
  const createMemberships = Boolean(input?.createMemberships);
  const customFieldCols = (input?.customFields ?? []).filter(
    (c) => c && c.include && typeof c.colIndex === "number" && c.label?.trim(),
  );

  const { headers, rows } = parseCsv(csvText);
  if (rows.length === 0) return { ok: false, error: "No rows to import." };
  if (rows.length > MAX_ROWS) {
    return { ok: false, error: `That file has too many rows (max ${MAX_ROWS.toLocaleString()}).` };
  }
  if (mapping.fullName === undefined && mapping.firstName === undefined && mapping.lastName === undefined) {
    return { ok: false, error: "Map at least a name column." };
  }

  // Existing clients, loaded once (current tenant). A row that is the same
  // person as a client (same email or phone and a compatible first name,
  // lib/people) fills that client's empty fields; someone else sharing an
  // email or phone (a family member) is a new client.
  const index = clientIndex();

  // Membership plans by lowercased name (for name-matched linking).
  const plans = createMemberships
    ? db.select().from(membershipPlans).where(eq(membershipPlans.isActive, true)).all()
    : [];
  const planByName = new Map(plans.map((p) => [p.name.trim().toLowerCase(), p]));

  let inserted = 0;
  let duplicates = 0;
  let invalid = 0;
  let updated = 0;
  let membershipsLinked = 0;
  let customFieldsSaved = 0;

  const customEntriesFor = (row: string[]) =>
    customFieldCols.map((col) => ({
      keyOrLabel: headers[col.colIndex] || col.label,
      label: col.label.trim(),
      value: row[col.colIndex] ?? "",
      sensitive: Boolean(col.sensitive),
    }));

  // One row. Rows are written in transactions of IMPORT_CHUNK (one commit
  // per chunk, so a big file takes seconds instead of a commit per row).
  const importRow = (row: string[]) => {
    const m = mapRow(row, mapping);
    const v = validateRow(m);
    if (!v.ok) {
      invalid++;
      return;
    }

    const key = dedupeKey(m);
    let firstName = m.firstName;
    let lastName = m.lastName;
    if (!firstName) {
      firstName = lastName || "Member";
      lastName = "";
    }
    const draft = { firstName, lastName, email: key.email, phone: m.phone || "", medicalNotes: m.notes || null };

    const same = index.find({ firstName: m.firstName || null, email: key.email, phone: m.phone });
    if (same) {
      // A row with no first name matched on contact details alone: it may be
      // someone else in the household, so it fills contact details only, never
      // the client's name, notes, or custom fields.
      const fill = m.firstName ? draft : { email: draft.email, phone: draft.phone };
      const { client, filled } = fillClientBlanks(same, fill);
      const cfWritten =
        m.firstName && customFieldCols.length > 0
          ? saveEntityCustomFields("client", client.id, customEntriesFor(row), "import")
          : 0;
      customFieldsSaved += cfWritten;
      if (filled || cfWritten > 0) {
        updated++;
        index.replace(client);
      } else {
        duplicates++;
      }
      return;
    }

    const joinIso = normalizeDate(m.joinDate);
    // No one in the index is this person, so no second lookup per row.
    const created = insertClient({
      ...draft,
      ...(joinIso ? { createdAt: new Date(`${joinIso}T00:00:00`) } : {}),
    });
    inserted++;
    index.add(created);
    if (customFieldCols.length > 0) {
      customFieldsSaved += saveEntityCustomFields("client", created.id, customEntriesFor(row), "import");
    }

    if (createMemberships && m.membershipPlan) {
      const plan = planByName.get(m.membershipPlan.trim().toLowerCase());
      if (plan) {
        const startDate = joinIso ?? new Date().toISOString().slice(0, 10);
        db
          .insert(clientMemberships)
          .values({
            membershipId: plan.id,
            clientId: created.id,
            membershipName: plan.name,
            priceCents: plan.priceCents,
            status: "active",
            startDate,
            nextBillingDate: addInterval(startDate, plan.billingInterval, plan.billingCount),
            billingInterval: plan.billingInterval,
            billingCount: plan.billingCount,
          })
          .run();
        membershipsLinked++;
      }
    }
  };
  for (let start = 0; start < rows.length; start += IMPORT_CHUNK) {
    db.transaction(() => {
      for (const row of rows.slice(start, start + IMPORT_CHUNK)) importRow(row);
    });
  }

  await logActivity(
    "clients.import",
    `Imported ${inserted} member${inserted === 1 ? "" : "s"} from spreadsheet${updated ? `, ${updated} updated` : ""}${customFieldsSaved ? `, ${customFieldsSaved} custom field values saved` : ""}`,
  );
  revalidatePath("/clients");
  revalidatePath("/settings/custom-fields");
  return { ok: true, inserted, duplicates, invalid, updated, membershipsLinked, customFieldsSaved };
}
