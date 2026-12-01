import "server-only";

import { and, eq, inArray } from "drizzle-orm";

import { getBusinessProfileForTenant } from "@/lib/businessProfile";
import { payments } from "@/lib/db/schema";
import { boundTenantId, getCurrentTenant, getTenantDbById, runWithTenant } from "@/lib/db/tenant";
import { renderEmailShell, sendEmailForTenant, textToParagraphs, type EmailAttachment, type SendOpts, type SendResult } from "@/lib/email";
import { logActivity } from "@/lib/queries";
import { getThemeForTenant, readKeyForTenant, setKey } from "@/lib/settings";
import { formatCents, type ReceiptSource } from "./model";
import { receiptPdf } from "./files";
import { claimReceiptEmail, ensureReceipt, getReceipt, issueReceipts, markReceiptEmailed, receiptEmailTo, releaseReceiptEmail } from "./store";
import type { Receipt } from "@/lib/db/schema";

/**
 * Issuing and emailing receipts when money is recorded.
 *
 * Every receipt is issued (numbered) the moment the money is recorded. The
 * business's setting "Email receipts automatically" (on unless switched off)
 * decides what is emailed on its own:
 *  - an online offer or voucher purchase: the PDF rides on the confirmation
 *    email it already gets (receiptAttachment);
 *  - a payment staff record that is not for a booking: emailed at once
 *    (receiptsForRecordedMoney);
 *  - a payment taken with a booking: emailed when the appointment is marked
 *    completed (receiptsForCompletedAppointment), never at booking.
 * An automatic send skips a receipt already emailed. Staff and Adonis can
 * email any receipt by hand at any time (emailReceipt). Every send is
 * fail-soft: a receipt that can't go never stops the payment.
 */

const SETTING = "receipts_auto_email";

/** How a receipt email is sent; tests pass their own. */
export type ReceiptSender = (tenantId: number, opts: SendOpts) => Promise<SendResult>;

/** The tenant a request or bound job is working for, or null with none. */
export function currentTenantIdOrNull(): number | null {
  const bound = boundTenantId();
  if (bound != null) return bound;
  try {
    return getCurrentTenant().id || null;
  } catch {
    return null;
  }
}

export function receiptsAutoEmailOn(tenantId: number): boolean {
  return readKeyForTenant<boolean>(tenantId, SETTING, true) !== false;
}

/** For the settings page (current tenant). */
export function setReceiptsAutoEmail(on: boolean): void {
  setKey(SETTING, on);
}

/**
 * The receipt PDF for an online purchase's confirmation email (the receipt is
 * issued now if it has none). Null when automatic receipts are off or it
 * can't be made.
 */
export async function receiptAttachment(tenantId: number, source: ReceiptSource): Promise<EmailAttachment | null> {
  try {
    const h = getTenantDbById(tenantId);
    const receipt = ensureReceipt(h, source);
    if (!receipt || !receiptsAutoEmailOn(tenantId)) return null;
    const file = await receiptPdf(h, tenantId, receipt.id);
    return file ? { filename: file.filename, mime: "application/pdf", content: Buffer.from(file.bytes) } : null;
  } catch (err) {
    console.error(`[receipts] attachment for ${source.kind} ${source.id} failed:`, err);
    return null;
  }
}

/** Email one receipt as a PDF to the client (or to `to`). Never throws. */
export async function emailReceipt(
  tenantId: number,
  receiptId: number,
  opts: { to?: string | null; userId?: number | null; send?: ReceiptSender } = {},
): Promise<SendResult & { to?: string; number?: string }> {
  try {
    const h = getTenantDbById(tenantId);
    const r = getReceipt(h, receiptId);
    if (!r) return { ok: false, error: "That receipt was not found." };
    const to = (opts.to ?? receiptEmailTo(h, r) ?? "").trim();
    if (!to) return { ok: false, error: "There is no email address for this receipt." };
    const file = await receiptPdf(h, tenantId, r.id);
    if (!file) return { ok: false, error: "That receipt could not be made." };
    if (file.view.state === "void") return { ok: false, error: `Receipt ${r.number} is void: its payment was removed. It is not sent.`, number: r.number };
    const business = getBusinessProfileForTenant(tenantId);
    const first = file.view.clientName.split(/\s+/)[0] ?? "";
    const what = file.view.lines.map((l) => l.description).join(", ");
    const body = `${first ? `Hi ${first},` : "Hi,"}\n\nYour receipt ${file.view.number} is attached. ${what ? `It is for ${what}. ` : ""}Total paid ${formatCents(file.view.netCents)}.\n\nKeep it for health insurance claims and tax relief.`;
    // Bound to the business so the email wears its brand, even when sent after the request.
    const html = runWithTenant(tenantId, () =>
      renderEmailShell({
        businessName: business.businessName,
        accent: getThemeForTenant(tenantId).accent,
        heading: `Receipt ${file.view.number}`,
        bodyHtml: textToParagraphs(body),
        footer: `Sent by ${business.businessName}.`,
      }),
    );
    const send = opts.send ?? sendEmailForTenant;
    const res = await runWithTenant(tenantId, () =>
      send(tenantId, {
        to,
        subject: `Your receipt ${file.view.number} from ${business.businessName}`,
        html,
        attachments: [{ filename: file.filename, mime: "application/pdf", content: Buffer.from(file.bytes) }],
      }),
    );
    if (res.ok) {
      markReceiptEmailed(h, r.id);
      await runWithTenant(tenantId, () =>
        logActivity("receipt.emailed", `Receipt ${file.view.number} emailed to ${to}`, { receiptId: r.id, clientId: r.clientId, userId: opts.userId ?? null }),
      ).catch(() => undefined);
      return { ...res, to, number: file.view.number };
    }
    return { ...res, number: file.view.number };
  } catch (err) {
    console.error(`[receipts] emailing receipt ${receiptId} failed:`, err);
    return { ok: false, error: err instanceof Error ? err.message : "The receipt could not be sent." };
  }
}

/**
 * Email each receipt not yet emailed, when the business has automatic
 * receipts on and there is an address. Money recording (lib/money/record.ts)
 * calls it for money it emails at once; a booking's wait for completion.
 */
export async function emailReceiptsAutomatically(tenantId: number, list: Receipt[], send?: ReceiptSender): Promise<number> {
  if (list.length === 0 || !receiptsAutoEmailOn(tenantId)) return 0;
  const h = getTenantDbById(tenantId);
  let sent = 0;
  for (const r of list) {
    let claimed = false;
    try {
      const fresh = getReceipt(h, r.id);
      if (!fresh || !receiptEmailTo(h, fresh)) continue;
      // Claim it first: only one caller (a double click, two completions) gets to send.
      claimed = claimReceiptEmail(h, fresh.id);
      if (!claimed) continue;
      const res = await emailReceipt(tenantId, fresh.id, { send });
      if (res.ok) sent++;
      else {
        releaseReceiptEmail(h, fresh.id);
        console.error(`[receipts] receipt ${fresh.number} not emailed:`, res.error);
      }
    } catch (err) {
      if (claimed) releaseReceiptEmail(h, r.id);
      console.error(`[receipts] receipt ${r.id} not emailed:`, err);
    }
  }
  return sent;
}

/**
 * Money was recorded (a booking, a package sale, a desk voucher sale, a
 * payment logged by hand): issue each receipt now, before this returns. A
 * payment not for a booking is then emailed in the background; one taken
 * with a booking waits for the appointment to be completed. `emailing`
 * settles when the background sends are done (tests await it).
 */
export function receiptsForRecordedMoney(
  tenantId: number | null,
  sources: ReceiptSource[],
  opts: { send?: ReceiptSender } = {},
): { receipts: Receipt[]; emailing: Promise<number> } {
  if (tenantId == null || sources.length === 0) return { receipts: [], emailing: Promise.resolve(0) };
  let issued: Receipt[] = [];
  try {
    issued = issueReceipts(getTenantDbById(tenantId), sources);
  } catch (err) {
    console.error("[receipts] issuing failed:", err);
    return { receipts: [], emailing: Promise.resolve(0) };
  }
  const h = getTenantDbById(tenantId);
  const notForBooking = issued.filter((r) => {
    if (r.paymentId == null) return true;
    const p = h.select({ appointmentId: payments.appointmentId }).from(payments).where(eq(payments.id, r.paymentId)).get();
    return p?.appointmentId == null;
  });
  const emailing = emailReceiptsAutomatically(tenantId, notForBooking, opts.send).catch((err) => {
    console.error("[receipts] automatic emails failed:", err);
    return 0;
  });
  return { receipts: issued, emailing };
}

/**
 * The appointment was marked completed: its booking's cash, card or bank
 * transfer receipts go out now (automatic receipts on, client has an email,
 * not emailed before). Never throws.
 */
export async function receiptsForCompletedAppointment(tenantId: number | null, appointmentId: number, opts: { send?: ReceiptSender } = {}): Promise<number> {
  if (tenantId == null) return 0;
  try {
    const h = getTenantDbById(tenantId);
    const rows = h
      .select({ id: payments.id })
      .from(payments)
      .where(and(eq(payments.appointmentId, appointmentId), inArray(payments.paymentMethod, ["cash", "card", "bank_transfer"])))
      .all();
    const list = issueReceipts(h, rows.map((p) => ({ kind: "payment" as const, id: p.id })));
    return await emailReceiptsAutomatically(tenantId, list, opts.send);
  } catch (err) {
    console.error(`[receipts] completion receipts for appointment ${appointmentId} failed:`, err);
    return 0;
  }
}
