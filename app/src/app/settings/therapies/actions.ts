"use server";

import { revalidatePath } from "next/cache";
import { getCurrentTenant } from "@/lib/db/tenant";
import { scheduleRedraft } from "@/lib/inbox/redraft";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/lib/db";
import {
  giftVouchers,
  packages,
  sessions,
  therapies,
} from "@/lib/db/schema";
import { requireAdmin } from "@/lib/auth";
import { parseSlotPattern } from "@/lib/scheduling/slotPattern";
import type { BulkTherapyInput } from "@/lib/therapies/bulk";
import { applyBulkTherapyUpdate, type BulkApplyResult } from "@/lib/therapies/bulkApply";

const therapySchema = z.object({
  name: z.string().min(1),
  colourHex: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  defaultDurationMinutes: z.coerce.number().int().positive(),
  defaultPriceEur: z.coerce.number().nonnegative(),
  description: z.string().optional().or(z.literal("")),
  isActive: z.coerce.boolean().optional(),
  staffing: z.enum(["whole", "setup"]).optional(),
});

/**
 * The three booking-pattern fields (lib/scheduling/slotPattern), blank = not
 * set. Throws a plain message on a bad value, as the zod parse does.
 */
function readPattern(formData: FormData) {
  const parsed = parseSlotPattern({
    interval: String(formData.get("slotIntervalMinutes") ?? ""),
    offset: String(formData.get("slotOffsetMinutes") ?? ""),
    gap: String(formData.get("bufferMinutes") ?? ""),
  });
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
}

function readForm(formData: FormData) {
  return {
    name: String(formData.get("name") ?? "").trim(),
    colourHex: String(formData.get("colourHex") ?? "").trim(),
    defaultDurationMinutes: Number(formData.get("defaultDurationMinutes") ?? 0),
    defaultPriceEur: Number(formData.get("defaultPriceEur") ?? 0),
    description: String(formData.get("description") ?? "").trim(),
    isActive: formData.get("isActive") === "on",
    staffing: String(formData.get("staffing") ?? "") || undefined,
  };
}

export async function createTherapyAction(formData: FormData) {
  await requireAdmin();
  const parsed = therapySchema.parse(readForm(formData));
  const pattern = readPattern(formData);
  db.insert(therapies)
    .values({
      ...pattern,
      name: parsed.name,
      colourHex: parsed.colourHex,
      defaultDurationMinutes: parsed.defaultDurationMinutes,
      defaultPriceEur: parsed.defaultPriceEur,
      description: parsed.description || null,
      isActive: parsed.isActive ?? true,
      ...(parsed.staffing ? { staffing: parsed.staffing } : {}),
    })
    .run();
  revalidatePath("/settings/therapies");
}

export async function updateTherapyAction(id: number, formData: FormData) {
  await requireAdmin();
  const parsed = therapySchema.parse(readForm(formData));
  const pattern = readPattern(formData);
  db.update(therapies)
    .set({
      ...pattern,
      name: parsed.name,
      colourHex: parsed.colourHex,
      defaultDurationMinutes: parsed.defaultDurationMinutes,
      defaultPriceEur: parsed.defaultPriceEur,
      description: parsed.description || null,
      isActive: parsed.isActive ?? true,
      ...(parsed.staffing ? { staffing: parsed.staffing } : {}),
    })
    .where(eq(therapies.id, id))
    .run();
  revalidatePath("/settings/therapies");
  revalidatePath("/appointments/rota");
  // Waiting AI drafts quote the old price until they are rewritten.
  scheduleRedraft(getCurrentTenant().id);
}

export async function toggleTherapyAction(id: number, isActive: boolean) {
  await requireAdmin();
  db.update(therapies)
    .set({ isActive })
    .where(eq(therapies.id, id))
    .run();
  revalidatePath("/settings/therapies");
  revalidatePath("/appointments/new");
  scheduleRedraft(getCurrentTenant().id);
}

/**
 * Hard-delete a therapy. Refuses if any historical row references it
 * (session log, package, voucher). The caller should show the returned
 * message via toast and suggest deactivation instead.
 */
export async function deleteTherapyAction(
  id: number,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  await requireAdmin();
  const sessionCount =
    db
      .select({ c: sql<number>`count(*)` })
      .from(sessions)
      .where(eq(sessions.therapyId, id))
      .get()?.c ?? 0;
  const packageCount =
    db
      .select({ c: sql<number>`count(*)` })
      .from(packages)
      .where(eq(packages.therapyId, id))
      .get()?.c ?? 0;
  const voucherCount =
    db
      .select({ c: sql<number>`count(*)` })
      .from(giftVouchers)
      .where(eq(giftVouchers.therapyId, id))
      .get()?.c ?? 0;

  const used = sessionCount + packageCount + voucherCount;
  if (used > 0) {
    const parts: string[] = [];
    if (sessionCount) parts.push(`${sessionCount} session${sessionCount > 1 ? "s" : ""}`);
    if (packageCount) parts.push(`${packageCount} package${packageCount > 1 ? "s" : ""}`);
    if (voucherCount) parts.push(`${voucherCount} voucher${voucherCount > 1 ? "s" : ""}`);
    return {
      ok: false,
      reason: `Can't delete — ${parts.join(", ")} reference this therapy. Deactivate instead.`,
    };
  }

  db.delete(therapies).where(eq(therapies.id, id)).run();
  revalidatePath("/settings/therapies");
  revalidatePath("/appointments/new");
  return { ok: true };
}

/**
 * Change several treatments at once (the list's Edit selected). The same
 * checks as the single editor (lib/therapies/bulk), one transaction, one
 * activity entry. Returns a plain error instead of throwing.
 */
export async function bulkUpdateTherapiesAction(ids: number[], input: BulkTherapyInput): Promise<BulkApplyResult> {
  await requireAdmin();
  const res = applyBulkTherapyUpdate(ids, input, { source: "settings" });
  if (res.ok && res.changed > 0) {
    revalidatePath("/settings/therapies");
    revalidatePath("/appointments/rota");
    revalidatePath("/appointments/new");
    // Waiting AI drafts quote the old price until they are rewritten.
    scheduleRedraft(getCurrentTenant().id);
  }
  return res;
}
