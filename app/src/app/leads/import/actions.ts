"use server";

import { revalidatePath } from "next/cache";

import { requireAdmin } from "@/lib/auth";
import { importLeadList, type LeadImportInput, type LeadImportOutcome } from "@/lib/leads/importList";

/**
 * Import a lead list into the CURRENT tenant (an authed admin request, so the
 * `db` proxy is the admin's business). Re-parses and re-checks every row on
 * the server; the wizard's preview is never trusted.
 */
export async function importLeadsAction(input: LeadImportInput): Promise<LeadImportOutcome> {
  await requireAdmin();
  const res = importLeadList({
    csvText: String(input?.csvText ?? ""),
    mapping: input?.mapping ?? {},
    pipelineId: Number(input?.pipelineId),
    stageId: Number(input?.stageId),
    followUps: input?.followUps === true,
  });
  if (res.ok) revalidatePath("/leads");
  return res;
}
