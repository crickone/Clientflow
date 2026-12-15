"use server";

import { revalidatePath } from "next/cache";

import { requireAdmin } from "@/lib/auth";
import { importMembers, type MemberImportRow } from "@/lib/people/importMembers";
import {
  getMigrationPlatform,
  parsePlatformCsv,
  type MigrationPlatformId,
} from "@/lib/platformImport/presets";

export interface PlatformImportResult {
  ok: true;
  platform: MigrationPlatformId;
  inserted: number;
  updated: number;
  duplicates: number;
  invalid: number;
  plansCreated: number;
  membershipsLinked: number;
}

export async function importFromPlatformAction(input: {
  platform: MigrationPlatformId;
  csvText: string;
  linkMemberships: boolean;
  createMissingPlans: boolean;
}): Promise<PlatformImportResult | { ok: false; error: string }> {
  await requireAdmin();

  const spec = getMigrationPlatform(input?.platform);
  if (!spec) return { ok: false, error: "Unsupported migration platform." };

  const csvText = String(input?.csvText ?? "");
  const preview = parsePlatformCsv(spec.id, csvText);
  if (preview.rows.length === 0) return { ok: false, error: "No rows found in that CSV file." };

  const linkMemberships = spec.supportsMemberships && Boolean(input.linkMemberships);
  const createMissingPlans = linkMemberships && Boolean(input.createMissingPlans);

  const normalized: MemberImportRow[] = preview.rows.map((r) => ({
    valid: r.valid,
    firstName: r.firstName,
    lastName: r.lastName,
    email: r.email,
    phone: r.phone,
    joinDateIso: r.joinDateIso,
    medicalNotes: r.medicalNotes,
    membershipPlan: r.membershipPlan,
    membershipActive: r.membershipActive,
  }));

  const res = await importMembers(normalized, {
    linkMemberships,
    createMissingPlans,
    planOriginLabel: spec.name,
    sourceLabel: spec.name,
    entityLabel: spec.entityLabel,
  });
  if (!res.ok) return res;

  revalidatePath("/clients");
  revalidatePath("/memberships");
  return {
    ok: true,
    platform: spec.id,
    inserted: res.inserted,
    updated: res.updated,
    duplicates: res.duplicates,
    invalid: res.invalid,
    plansCreated: res.plansCreated,
    membershipsLinked: res.membershipsLinked,
  };
}
