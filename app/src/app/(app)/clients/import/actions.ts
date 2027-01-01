"use server";

import { revalidatePath } from "next/cache";

import { requireAdmin } from "@/lib/auth";
import {
  mapRow,
  normalizeDate,
  parseCsv,
  validateRow,
  type ColumnMapping,
  type CustomFieldColumnMapping,
} from "@/lib/memberImport";
import { importMembers, type MemberImportRow } from "@/lib/people/importMembers";

export interface ImportResult {
  ok: true;
  inserted: number;
  duplicates: number;
  invalid: number;
  updated: number;
  membershipsLinked: number;
  customFieldsSaved: number;
}

/**
 * Import members from a mapped CSV/spreadsheet into the CURRENT tenant's
 * clients table. Re-parses + re-validates server-side and delegates all
 * persistence, deduplication, custom fields, and membership linking to
 * `lib/people/importMembers.ts`.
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
  if (mapping.fullName === undefined && mapping.firstName === undefined && mapping.lastName === undefined) {
    return { ok: false, error: "Map at least a name column." };
  }

  const normalized: MemberImportRow[] = rows.map((row) => {
    const m = mapRow(row, mapping);
    const v = validateRow(m);
    return {
      valid: v.ok,
      firstName: m.firstName,
      lastName: m.lastName,
      hasFirstName: Boolean(m.firstName.trim()),
      email: m.email,
      phone: m.phone,
      joinDateIso: normalizeDate(m.joinDate),
      medicalNotes: m.notes || null,
      membershipPlan: m.membershipPlan || null,
      membershipActive: Boolean(m.membershipPlan),
      customFields:
        customFieldCols.length > 0
          ? customFieldCols.map((col) => ({
              keyOrLabel: headers[col.colIndex] || col.label,
              label: col.label.trim(),
              value: row[col.colIndex] ?? "",
              sensitive: Boolean(col.sensitive),
            }))
          : undefined,
    };
  });

  const res = await importMembers(normalized, {
    linkMemberships: createMemberships,
    sourceLabel: "spreadsheet",
  });
  if (!res.ok) return res;

  revalidatePath("/clients");
  revalidatePath("/settings/custom-fields");
  return {
    ok: true,
    inserted: res.inserted,
    duplicates: res.duplicates,
    invalid: res.invalid,
    updated: res.updated,
    membershipsLinked: res.membershipsLinked,
    customFieldsSaved: res.customFieldsSaved,
  };
}
