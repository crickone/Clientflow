"use server";

import { revalidatePath } from "next/cache";

import { requireAdmin } from "@/lib/auth";
import { importLeadList, type LeadImportInput, type LeadImportOutcome } from "@/lib/leads/importList";

/**
 * Import a lead list into the CURRENT tenant (an authed admin request, so the
 * `db` proxy is the admin's business). Re-parses and re-checks every row on
 * the server, and checks the column mapping; the wizard's preview is never
 * trusted.
 */
export async function importLeadsAction(input: LeadImportInput): Promise<LeadImportOutcome> {
  await requireAdmin();
  let res: LeadImportOutcome;
  try {
    res = importLeadList({
      csvText: String(input?.csvText ?? ""),
      // Checked field by field inside (lib/leadImport cleanLeadMapping).
      mapping: input?.mapping ?? {},
      pipelineId: Number(input?.pipelineId),
      stageId: Number(input?.stageId),
      followUps: input?.followUps === true,
    });
  } catch (err) {
    console.error("[leads] import failed:", err);
    return { ok: false, error: "The import stopped part way. Check the board before you try again." };
  }
  if (res.ok) revalidatePath("/leads");
  return res;
}
