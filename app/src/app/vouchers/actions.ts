"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { redirect } from "next/navigation";
import { z } from "zod";

import { getBusinessProfile } from "@/lib/businessProfile";
import { logActivity } from "@/lib/queries";
import { codePrefix, dublinDate, expiryDate as minExpiryDate, MIN_EXPIRY_YEARS } from "@/lib/vouchers/model";
import { createDeskVoucher } from "@/lib/vouchers/store";
import { currentTenantIdOrNull, receiptsForRecordedMoney } from "@/lib/receipts/email";

const voucherSchema = z.object({
  purchaserName: z.string().min(1),
  purchaserEmail: z.string().optional().or(z.literal("")),
  purchaserPhone: z.string().optional().or(z.literal("")),
  purchaserClientId: z.coerce.number().int().positive().optional(),
  recipientName: z.string().optional().or(z.literal("")),
  recipientPhone: z.string().optional().or(z.literal("")),
  recipientClientId: z.coerce.number().int().positive().optional(),
  therapyId: z.string().optional(),
  valueEur: z.coerce.number().positive(),
  expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  paymentMethod: z.enum(["cash", "card", "bank_transfer"]).optional(),
});

function optionalId(raw: FormDataEntryValue | null) {
  return raw && String(raw).length > 0 ? raw : undefined;
}

function optionalText(raw: FormDataEntryValue | null) {
  return typeof raw === "string" ? raw : undefined;
}

/** A voucher sold at the desk. Returns the reason when it is refused; redirects to the list when made. */
export async function createVoucherAction(formData: FormData): Promise<{ ok: false; error: string }> {
  await requireUser();
  const parsed = voucherSchema.safeParse({
    purchaserName: formData.get("purchaserName"),
    purchaserEmail: optionalText(formData.get("purchaserEmail")),
    purchaserPhone: optionalText(formData.get("purchaserPhone")),
    purchaserClientId: optionalId(formData.get("purchaserClientId")),
    recipientName: optionalText(formData.get("recipientName")),
    recipientPhone: optionalText(formData.get("recipientPhone")),
    recipientClientId: optionalId(formData.get("recipientClientId")),
    therapyId: optionalText(formData.get("therapyId")),
    valueEur: formData.get("valueEur"),
    expiryDate: formData.get("expiryDate"),
    paymentMethod: optionalId(formData.get("paymentMethod")),
  });
  if (!parsed.success) return { ok: false, error: "Add the buyer's name, a value and an expiry date." };
  const p = parsed.data;

  // Irish law: a gift voucher lasts at least 5 years. An earlier date typed at
  // the desk is moved up to the minimum rather than refused.
  const purchaseDate = dublinDate(Date.now());
  const floor = minExpiryDate(purchaseDate, MIN_EXPIRY_YEARS);
  const expiry = p.expiryDate < floor ? floor : p.expiryDate;

  const made = createDeskVoucher({
    prefix: codePrefix(getBusinessProfile().businessName),
    purchaserName: p.purchaserName,
    purchaserEmail: p.purchaserEmail || null,
    purchaserPhone: p.purchaserPhone || null,
    purchaserClientId: p.purchaserClientId ?? null,
    recipientName: p.recipientName || null,
    recipientPhone: p.recipientPhone || null,
    recipientClientId: p.recipientClientId ?? null,
    therapyId: p.therapyId ? Number(p.therapyId) : null,
    valueEur: p.valueEur,
    purchaseDate,
    expiryDate: expiry,
    paymentMethod: p.paymentMethod ?? null,
  });
  if (!made.ok) return made;
  // The sale's receipt, emailed to the buyer when the business has automatic receipts on.
  receiptsForRecordedMoney(currentTenantIdOrNull(), [{ kind: "gift_voucher", id: made.voucher.id }]);

  await logActivity("voucher.new", `Voucher ${made.voucher.code} sold to ${p.purchaserName}`, { code: made.voucher.code });

  revalidatePath("/vouchers");
  redirect("/vouchers");
}
