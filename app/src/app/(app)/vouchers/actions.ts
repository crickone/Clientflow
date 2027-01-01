"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { redirect } from "next/navigation";
import { z } from "zod";

import { getBusinessProfile } from "@/lib/businessProfile";
import { getCurrentTenant } from "@/lib/db/tenant";
import { codePrefix, dublinDate, expiryDate as minExpiryDate, isEmail, MIN_EXPIRY_YEARS } from "@/lib/vouchers/model";
import { createDeskVoucher } from "@/lib/vouchers/store";
import { sendVoucherByEmail } from "@/lib/vouchers/deliver";
import { recordMoney } from "@/lib/money/record";

const voucherSchema = z.object({
  purchaserName: z.string().min(1),
  purchaserEmail: z.string().optional().or(z.literal("")),
  purchaserPhone: z.string().optional().or(z.literal("")),
  purchaserClientId: z.coerce.number().int().positive().optional(),
  recipientName: z.string().optional().or(z.literal("")),
  recipientEmail: z.string().optional().or(z.literal("")),
  recipientPhone: z.string().optional().or(z.literal("")),
  recipientClientId: z.coerce.number().int().positive().optional(),
  therapyId: z.string().optional(),
  valueEur: z.coerce.number().positive(),
  expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  message: z.string().max(400).optional().or(z.literal("")),
  paymentMethod: z.enum(["cash", "card", "bank_transfer"]).optional(),
  sendEmailNow: z.string().optional(),
  emailTo: z.string().optional().or(z.literal("")),
  emailTemplate: z.enum(["gift", "copy"]).optional(),
});

function optionalId(raw: FormDataEntryValue | null) {
  return raw && String(raw).length > 0 ? raw : undefined;
}

function optionalText(raw: FormDataEntryValue | null) {
  return typeof raw === "string" ? raw : undefined;
}

/** A voucher sold at the desk. Returns the reason when it is refused; redirects to the new voucher when made. */
export async function createVoucherAction(formData: FormData): Promise<{ ok: false; error: string }> {
  await requireUser();
  const parsed = voucherSchema.safeParse({
    purchaserName: formData.get("purchaserName"),
    purchaserEmail: optionalText(formData.get("purchaserEmail")),
    purchaserPhone: optionalText(formData.get("purchaserPhone")),
    purchaserClientId: optionalId(formData.get("purchaserClientId")),
    recipientName: optionalText(formData.get("recipientName")),
    recipientEmail: optionalText(formData.get("recipientEmail")),
    recipientPhone: optionalText(formData.get("recipientPhone")),
    recipientClientId: optionalId(formData.get("recipientClientId")),
    therapyId: optionalText(formData.get("therapyId")),
    valueEur: formData.get("valueEur"),
    expiryDate: formData.get("expiryDate"),
    message: optionalText(formData.get("message")),
    paymentMethod: optionalId(formData.get("paymentMethod")),
    sendEmailNow: optionalText(formData.get("sendEmailNow")),
    emailTo: optionalText(formData.get("emailTo")),
    emailTemplate: optionalId(formData.get("emailTemplate")),
  });
  if (!parsed.success) return { ok: false, error: "Add the buyer's name, a value and an expiry date." };
  const p = parsed.data;

  const wantsEmail = p.sendEmailNow === "on";
  const targetEmail = (p.emailTo || p.recipientEmail || p.purchaserEmail || "").trim().toLowerCase();
  if (wantsEmail && !isEmail(targetEmail)) {
    return { ok: false, error: "Enter a full email address to send the voucher to, or untick Email voucher now." };
  }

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
    recipientEmail: p.recipientEmail || null,
    recipientPhone: p.recipientPhone || null,
    recipientClientId: p.recipientClientId ?? null,
    therapyId: p.therapyId ? Number(p.therapyId) : null,
    valueEur: p.valueEur,
    purchaseDate,
    expiryDate: expiry,
    message: p.message || null,
    paymentMethod: p.paymentMethod ?? null,
  });
  if (!made.ok) return made;

  // The sale's receipt (emailed to the buyer when the business has automatic
  // receipts on) and its activity entry (lib/money/record.ts).
  await recordMoney({ kind: "desk_voucher_sale", voucherId: made.voucher.id, code: made.voucher.code, purchaserName: p.purchaserName });

  let emailQuery = "";
  if (wantsEmail && targetEmail) {
    const sent = await sendVoucherByEmail(getCurrentTenant().id, {
      voucherId: made.voucher.id,
      toEmail: targetEmail,
      template: p.emailTemplate,
    });
    emailQuery = sent.ok
      ? `?emailed=${encodeURIComponent(targetEmail)}`
      : `?emailError=${encodeURIComponent(sent.error)}`;
  }

  revalidatePath("/vouchers");
  redirect(`/vouchers/${encodeURIComponent(made.voucher.code)}${emailQuery}`);
}
