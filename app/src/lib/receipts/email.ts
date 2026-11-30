import "server-only";

import { getBusinessProfileForTenant } from "@/lib/businessProfile";
import { boundTenantId, getCurrentTenant, getTenantDbById, runWithTenant } from "@/lib/db/tenant";
import { renderEmailShell, sendEmailForTenant, textToParagraphs, type EmailAttachment, type SendResult } from "@/lib/email";
import { logActivity } from "@/lib/queries";
import { getThemeForTenant, readKeyForTenant, setKey } from "@/lib/settings";
import { formatCents, type ReceiptSource } from "./model";
import { receiptPdf } from "./files";
import { ensureReceipt, getReceipt, receiptEmailTo } from "./store";

/**
 * Emailing receipts. A business has one setting, "Email receipts
 * automatically" (on unless switched off). With it on:
 *  - an online offer or voucher purchase carries its receipt PDF on the
 *    confirmation email it already gets (receiptAttachment), and
 *  - a cash, card or bank transfer payment staff record for a client with an
 *    email gets its own short email with the PDF (queueReceiptEmails).
 * Staff and Adonis can always email a receipt by hand (emailReceipt).
 * Every send is fail-soft: a receipt that can't go never stops the payment.
 */

const SETTING = "receipts_auto_email";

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
 * The receipt PDF for an online purchase's confirmation email, issued now if
 * it has none. Null when automatic receipts are off or it can't be made.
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
export async function emailReceipt(tenantId: number, receiptId: number, opts: { to?: string | null; userId?: number | null } = {}): Promise<SendResult & { to?: string; number?: string }> {
  try {
    const h = getTenantDbById(tenantId);
    const r = getReceipt(h, receiptId);
    if (!r) return { ok: false, error: "That receipt was not found." };
    const to = (opts.to ?? receiptEmailTo(h, r) ?? "").trim();
    if (!to) return { ok: false, error: "There is no email address for this receipt." };
    const file = await receiptPdf(h, tenantId, r.id);
    if (!file) return { ok: false, error: "That receipt could not be made." };
    const business = getBusinessProfileForTenant(tenantId);
    const first = file.view.clientName.split(/\s+/)[0] ?? "";
    const what = file.view.lines.map((l) => l.description).join(", ");
    const body = `${first ? `Hi ${first},` : "Hi,"}\n\nYour receipt ${file.view.number} is attached. ${what ? `It is for ${what}. ` : ""}Total paid ${formatCents(file.view.netCents)}.\n\nKeep it for health insurance claims and tax relief.`;
    const html = renderEmailShell({
      businessName: business.businessName,
      accent: getThemeForTenant(tenantId).accent,
      heading: `Receipt ${file.view.number}`,
      bodyHtml: textToParagraphs(body),
      footer: `Sent by ${business.businessName}.`,
    });
    const res = await runWithTenant(tenantId, () =>
      sendEmailForTenant(tenantId, {
        to,
        subject: `Your receipt ${file.view.number} from ${business.businessName}`,
        html,
        attachments: [{ filename: file.filename, mime: "application/pdf", content: Buffer.from(file.bytes) }],
      }),
    );
    if (res.ok) {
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
 * After staff record payments: issue each one's receipt and, with automatic
 * receipts on, email it to the client when they have an email. Runs in the
 * background; call it with `void`.
 */
export async function queueReceiptEmails(tenantId: number | null, sources: ReceiptSource[]): Promise<void> {
  if (tenantId == null || sources.length === 0) return;
  for (const source of sources) {
    try {
      const h = getTenantDbById(tenantId);
      const r = ensureReceipt(h, source);
      if (!r || !receiptsAutoEmailOn(tenantId)) continue;
      if (!receiptEmailTo(h, r)) continue;
      const res = await emailReceipt(tenantId, r.id);
      if (!res.ok) console.error(`[receipts] receipt ${r.number} not emailed:`, res.error);
    } catch (err) {
      console.error(`[receipts] receipt for ${source.kind} ${source.id} failed:`, err);
    }
  }
}
