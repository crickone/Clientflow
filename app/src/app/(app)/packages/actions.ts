"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/lib/db";
import { giftVouchers, packages } from "@/lib/db/schema";
import { createPackage } from "@/lib/packages";
import { recordMoney } from "@/lib/money/record";

const sellSchema = z.object({
  clientId: z.coerce.number().int().positive(),
  therapyId: z.coerce.number().int().positive(),
  totalSessions: z.coerce.number().int().positive(),
  pricePaidEur: z.coerce.number().nonnegative(),
  expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  paymentMethod: z.enum(["cash", "card", "bank_transfer"]),
  packageName: z.string().min(1),
  notes: z.string().optional(),
  voucherCode: z.string().optional(),
});

export interface VoucherLookupResult {
  ok: boolean;
  error?: string;
  code?: string;
  voucherId?: number;
  balanceEur?: number;
  valueEur?: number;
  therapyId?: number | null;
  expiryDate?: string;
}

export async function lookupVoucherAction(
  rawCode: string,
  opts: { clientId?: number; therapyId?: number },
): Promise<VoucherLookupResult> {
  await requireUser();
  const code = rawCode.trim().toUpperCase();
  if (!code) return { ok: false, error: "Enter a voucher code." };

  const v = db
    .select()
    .from(giftVouchers)
    .where(eq(giftVouchers.code, code))
    .get();
  if (!v) return { ok: false, error: "Voucher not found." };
  if (v.cancelledAt) return { ok: false, error: "This voucher was cancelled." };
  if (v.kind === "treatment") return { ok: false, error: "A treatment voucher is used when its session is booked." };

  const today = new Date().toISOString().slice(0, 10);
  if (v.expiryDate < today) return { ok: false, error: "Voucher has expired." };
  if (v.balanceEur <= 0) return { ok: false, error: "Voucher has no balance left." };
  if (v.therapyId != null && opts.therapyId != null && v.therapyId !== opts.therapyId) {
    return {
      ok: false,
      error: "Voucher is restricted to a different therapy.",
    };
  }
  if (
    v.recipientClientId != null &&
    opts.clientId != null &&
    v.recipientClientId !== opts.clientId
  ) {
    return {
      ok: false,
      error: "Voucher belongs to a different client.",
    };
  }
  if (
    v.recipientClientId == null &&
    v.redeemedByClientId != null &&
    opts.clientId != null &&
    v.redeemedByClientId !== opts.clientId
  ) {
    return {
      ok: false,
      error: "Voucher has already been used by another client.",
    };
  }

  return {
    ok: true,
    code: v.code,
    voucherId: v.id,
    balanceEur: v.balanceEur,
    valueEur: v.valueEur,
    therapyId: v.therapyId,
    expiryDate: v.expiryDate,
  };
}

export async function sellPackageAction(formData: FormData): Promise<{ ok: false; error: string } | void> {
  const staff = await requireUser();
  const parsed = sellSchema.parse({
    clientId: formData.get("clientId"),
    therapyId: formData.get("therapyId"),
    totalSessions: formData.get("totalSessions"),
    pricePaidEur: formData.get("pricePaidEur"),
    expiryDate: formData.get("expiryDate"),
    paymentMethod: formData.get("paymentMethod"),
    packageName: formData.get("packageName"),
    notes: formData.get("notes") || undefined,
    voucherCode: formData.get("voucherCode") || undefined,
  });

  // Optional voucher redemption — re-validate server-side.
  let voucherApplied = 0;
  let voucherRow: { id: number; code: string; balanceEur: number } | null = null;
  if (parsed.voucherCode) {
    const code = parsed.voucherCode.trim().toUpperCase();
    const v = db
      .select()
      .from(giftVouchers)
      .where(eq(giftVouchers.code, code))
      .get();
    if (!v) throw new Error("Voucher not found.");
    if (v.cancelledAt) throw new Error("This voucher was cancelled.");
    if (v.kind === "treatment") throw new Error("A treatment voucher is used when its session is booked.");
    const today = new Date().toISOString().slice(0, 10);
    if (v.expiryDate < today) throw new Error("Voucher has expired.");
    if (v.balanceEur <= 0) throw new Error("Voucher has no balance left.");
    if (v.therapyId != null && v.therapyId !== parsed.therapyId) {
      throw new Error("Voucher is restricted to a different therapy.");
    }
    if (
      v.recipientClientId != null &&
      v.recipientClientId !== parsed.clientId
    ) {
      throw new Error("Voucher belongs to a different client.");
    }
    if (
      v.recipientClientId == null &&
      v.redeemedByClientId != null &&
      v.redeemedByClientId !== parsed.clientId
    ) {
      throw new Error("Voucher has already been used by another client.");
    }
    voucherApplied = Math.min(v.balanceEur, parsed.pricePaidEur);
    voucherRow = { id: v.id, code: v.code, balanceEur: v.balanceEur };
  }

  const packageId = createPackage({
    clientId: parsed.clientId,
    therapyId: parsed.therapyId,
    packageName: parsed.packageName,
    totalSessions: parsed.totalSessions,
    pricePaidEur: parsed.pricePaidEur,
    expiryDate: parsed.expiryDate,
    notes: parsed.notes ?? null,
  });

  // The sale through Money recording (lib/money/record.ts): the voucher's
  // payment row, its redemption and new balance, and the rest by the chosen
  // method, together; then its receipt, the activity entry and the lead's move.
  const recorded = await recordMoney({
    kind: "package_sale",
    clientId: parsed.clientId,
    packageId,
    packageName: parsed.packageName,
    priceEur: parsed.pricePaidEur,
    method: parsed.paymentMethod,
    voucher: voucherRow ? { id: voucherRow.id, code: voucherRow.code, appliedEur: voucherApplied, userId: staff.id } : null,
  });
  if (!recorded.ok) {
    // Another use took the balance since it was read. Nothing was written, so
    // remove the package created just above: no half-recorded sale. (The
    // payment row needs the package id, so the package has to exist first.)
    db.delete(packages).where(eq(packages.id, packageId)).run();
    return { ok: false, error: recorded.error };
  }

  revalidatePath("/packages");
  revalidatePath("/vouchers");
  revalidatePath(`/clients/${parsed.clientId}`);
  redirect(`/clients/${parsed.clientId}`);
}
