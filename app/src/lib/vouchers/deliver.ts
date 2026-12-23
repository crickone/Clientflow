import "server-only";

import { runWithTenant } from "@/lib/db/tenant";
import { logActivity } from "@/lib/queries";
import { notifyVoucherDeliveryFailed } from "@/lib/notifications/notify";
import type { SendResult } from "@/lib/email";
import type { Voucher, VoucherOrder } from "@/lib/db/schema";
import { getWhatsAppBridge } from "@/lib/whatsapp";
import { isWhatsAppConfiguredForTenant } from "@/lib/whatsapp/config";
import { giftChannel, giftWhatsAppText, isDeliveryDue, isEmail, parseColourway, phoneForDisplay, voucherTitle } from "./model";
import {
  claimDelivery,
  ensureVoucherPresentation,
  failDelivery,
  getVoucherById,
  getVoucherOrder,
  markDelivered,
  orderForVoucher,
  pendingGiftOrders,
  recordVoucherEmailSent,
  resetDelivery,
  resolveTenantSiteForVoucher,
  therapyName,
} from "./store";
import {
  isTransientDeliveryError,
  renderCustomerVoucherEmail,
  renderGiftEmail,
  renderReceiptEmail,
  sendVoucherEmail,
  voucherBrand,
  type VoucherMailer,
} from "./email";
import { receiptAttachment } from "@/lib/receipts/email";

/**
 * Gifts to recipients. Sent at once when the buyer chose "now", and otherwise
 * by the minute dispatch ticker at 09:00 Irish time on the chosen day. Each
 * send is claimed first (claimDelivery), so the purchase and the ticker can't
 * both send it. A failure is kept on the order for staff, who see it on the
 * voucher with a Resend button; it is not retried by itself, so a bad address
 * doesn't get a message a minute.
 *
 * How it goes (model giftChannel): to the recipient's email when the buyer
 * gave one; else one WhatsApp message to their phone when the business has
 * WhatsApp connected; else to the buyer's email, to pass on.
 */

/** The business's WhatsApp, for the one transactional gift message. Swapped out in tests. */
export interface VoucherWhatsApp {
  connected(tenantId: number): boolean;
  /** Never throws. */
  send(tenantId: number, phone: string, text: string): Promise<SendResult>;
}

export const voucherWhatsApp: VoucherWhatsApp = {
  connected(tenantId) {
    try {
      return isWhatsAppConfiguredForTenant(tenantId);
    } catch (err) {
      console.error("[vouchers] WhatsApp settings unreadable:", err);
      return false;
    }
  },
  send(tenantId, phone, text) {
    return runWithTenant(tenantId, async (): Promise<SendResult> => {
      try {
        const { providerMessageId } = await getWhatsAppBridge().sendText(phone, text);
        return { ok: true, id: providerMessageId };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : "The WhatsApp message could not be sent." };
      }
    });
  },
};

export async function deliverGift(
  tenantId: number,
  orderId: number,
  send: VoucherMailer = sendVoucherEmail,
  now = Date.now(),
  whatsapp: VoucherWhatsApp = voucherWhatsApp,
): Promise<"sent" | "failed" | "skipped"> {
  return runWithTenant(tenantId, async () => {
    const order = getVoucherOrder(orderId);
    if (!order || order.status !== "paid" || order.deliverTo !== "recipient" || !order.giftVoucherId) return "skipped";
    const voucher = getVoucherById(order.giftVoucherId);
    const colourway = parseColourway(voucher?.colourway ?? order.colourway);
    if (!voucher || !voucher.viewToken || !colourway || voucher.cancelledAt) return "skipped";
    const channel = giftChannel(order, order.recipientEmail ? false : whatsapp.connected(tenantId));
    if (!claimDelivery(order.id, now, channel)) return "skipped";

    const revealUrl = `${order.siteUrl}/v/${voucher.viewToken}`;
    const to = channel === "email" ? order.recipientEmail! : channel === "buyer" ? order.buyerEmail : phoneForDisplay(order.recipientPhone);
    let r: SendResult;
    try {
      const brand = voucherBrand(tenantId, order.siteId, order.siteUrl);
      if (channel === "whatsapp") {
        const text = giftWhatsAppText({ fromName: order.fromName, businessName: brand.businessName, revealUrl });
        r = await whatsapp.send(tenantId, order.recipientPhone!, text);
        if (!r.ok && isTransientDeliveryError(r.error)) {
          await new Promise((resolve) => setTimeout(resolve, 2000));
          r = await whatsapp.send(tenantId, order.recipientPhone!, text);
        }
      } else {
        const { subject, html } = renderGiftEmail({
          brand,
          colourway,
          fromName: order.fromName,
          toName: order.recipientName,
          message: order.message,
          title: voucherTitle({ kind: order.kind, valueEur: order.valueCents / 100, therapyName: therapyName(order.therapyId) }),
          code: voucher.code,
          expiry: voucher.expiryDate,
          revealUrl,
          passOn: channel === "buyer",
        });
        r = await send(tenantId, { to, subject, html });
      }
    } catch (err) {
      r = { ok: false, error: err instanceof Error ? err.message : "The gift could not be sent." };
    }
    const what = channel === "whatsapp" ? "WhatsApp message" : "email";
    if (r.ok) {
      console.log(
        `[vouchers] tenant ${tenantId} delivered order #${order.id} (${voucher.code}) to ${to} via ${channel}${order.deliverOn ? ` (scheduled ${order.deliverOn})` : ""}`,
      );
      if (channel !== "email") {
        await logActivity(
          channel === "whatsapp" ? "voucher_gift_whatsapp" : "voucher_gift_to_buyer",
          channel === "whatsapp"
            ? `Voucher ${voucher.code} was sent to ${order.recipientName} by WhatsApp at ${to}.`
            : `Voucher ${voucher.code} was emailed to the buyer at ${to} to pass on to ${order.recipientName}.`,
          { orderId: order.id, voucherId: voucher.id },
        ).catch((err) => console.error("[vouchers] gift log failed", err));
      }
      return "sent";
    }
    failDelivery(order.id, r.error);
    console.error(`[vouchers] tenant ${tenantId} failed to deliver order #${order.id} (${voucher.code}) to ${to} via ${channel}: ${r.error}`);
    notifyVoucherDeliveryFailed({
      orderId: order.id,
      code: voucher.code,
      recipientName: order.recipientName,
      to,
      error: r.error,
    });
    await logActivity("voucher_gift_failed", `The gift ${what} for voucher ${voucher.code} to ${to} failed: ${r.error}`, {
      orderId: order.id,
      voucherId: voucher.id,
    });
    return "failed";
  });
}

/** The ticker's pass for one business: every gift whose day and hour have come. Returns how many went. */
export async function dispatchDueVoucherGifts(
  tenantId: number,
  now = Date.now(),
  send: VoucherMailer = sendVoucherEmail,
  whatsapp: VoucherWhatsApp = voucherWhatsApp,
): Promise<number> {
  const due = runWithTenant(tenantId, () => pendingGiftOrders().filter((o) => isDeliveryDue(o.deliverOn, now)));
  let sent = 0;
  for (const o of due) {
    if ((await deliverGift(tenantId, o.id, send, now, whatsapp)) === "sent") sent++;
  }
  return sent;
}

/**
 * Staff: send it again. A gift for a recipient goes to the recipient (now,
 * whatever date was chosen), by the same channel rule; a voucher sent to the
 * buyer re-sends the receipt, which carries the voucher link.
 */
export async function resendVoucherEmails(
  tenantId: number,
  orderId: number,
  send: VoucherMailer = sendVoucherEmail,
  whatsapp: VoucherWhatsApp = voucherWhatsApp,
): Promise<SendResult> {
  const order = runWithTenant(tenantId, () => getVoucherOrder(orderId));
  if (!order || order.status !== "paid" || !order.giftVoucherId) return { ok: false, error: "This voucher has no paid online order." };
  if (order.deliverTo === "recipient") {
    runWithTenant(tenantId, () => resetDelivery(order.id));
    const r = await deliverGift(tenantId, order.id, send, Date.now(), whatsapp);
    if (r === "sent") return { ok: true, id: "" };
    const after = runWithTenant(tenantId, () => getVoucherOrder(order.id));
    return { ok: false, error: after?.deliveryError || "The gift could not be sent." };
  }
  return runWithTenant(tenantId, async () => {
    const voucher = getVoucherById(order.giftVoucherId!);
    if (!voucher) return { ok: false as const, error: "The voucher is missing." };
    const r = await sendReceipt(tenantId, order, voucher, send, whatsapp);
    if (r.ok) markDelivered(order.id);
    return r;
  });
}

/** The buyer's receipt with the voucher link. Never throws. */
export async function sendReceipt(
  tenantId: number,
  order: VoucherOrder,
  voucher: Voucher,
  send: VoucherMailer = sendVoucherEmail,
  whatsapp: VoucherWhatsApp = voucherWhatsApp,
): Promise<SendResult> {
  try {
    const colourway = parseColourway(voucher.colourway ?? order.colourway);
    if (!colourway || !voucher.viewToken) return { ok: false as const, error: "The voucher is missing its card or link." };
    const { subject, html } = renderReceiptEmail({
      brand: voucherBrand(tenantId, order.siteId, order.siteUrl),
      colourway,
      buyerName: order.buyerName,
      toName: order.recipientName,
      title: voucherTitle({ kind: order.kind, valueEur: order.valueCents / 100, therapyName: therapyName(order.therapyId) }),
      paidEur: order.valueCents / 100,
      code: voucher.code,
      expiry: voucher.expiryDate,
      revealUrl: `${order.siteUrl}/v/${voucher.viewToken}`,
      deliverTo: order.deliverTo,
      recipientEmail: order.recipientEmail,
      recipientPhone: order.recipientPhone ? phoneForDisplay(order.recipientPhone) : null,
      channel: order.deliverTo === "recipient" ? giftChannel(order, order.recipientEmail ? false : whatsapp.connected(tenantId)) : null,
      deliverOn: order.deliverOn,
    });
    // With automatic receipts on, the buyer's receipt PDF rides on this email (lib/receipts).
    const pdf = await receiptAttachment(tenantId, { kind: "voucher_order", id: order.id });
    const r = await send(tenantId, { to: order.buyerEmail, subject, html, ...(pdf ? { attachments: [pdf] } : {}) });
    if (!r.ok) console.error(`[vouchers] receipt for order ${order.id} failed:`, r.error);
    return r;
  } catch (err) {
    console.error(`[vouchers] receipt for order ${order.id} failed:`, err);
    return { ok: false as const, error: err instanceof Error ? err.message : "The receipt could not be sent." };
  }
}

const DIRECT_SEND_COOLDOWN_MS = 30_000;

/**
 * Staff-triggered email for ANY voucher (cash, phone, desk or online):
 * sends a branded gift voucher email to the specified address — either as a
 * customer copy ("Your <Business> gift voucher") or as a gift to a recipient
 * ("<From> sent you a gift"). Lazily mints a view token + card colourway for
 * desk vouchers so customers get a live reveal link when the business has a site.
 */
export async function sendVoucherByEmail(
  tenantId: number,
  input: {
    voucherId: number;
    toEmail: string;
    template?: "gift" | "copy";
    message?: string | null;
  },
  send: VoucherMailer = sendVoucherEmail,
  now = Date.now(),
): Promise<SendResult & { toEmail?: string; revealUrl?: string | null }> {
  return runWithTenant(tenantId, async () => {
    const cleanEmail = String(input.toEmail ?? "").trim().toLowerCase();
    if (!isEmail(cleanEmail)) {
      return { ok: false as const, error: "Enter a full email address." };
    }
    const voucher = getVoucherById(input.voucherId);
    if (!voucher) return { ok: false as const, error: "Voucher not found." };
    if (voucher.cancelledAt) return { ok: false as const, error: "Cancelled vouchers cannot be emailed." };

    if (
      voucher.emailedAt &&
      voucher.emailedTo?.toLowerCase() === cleanEmail &&
      now - voucher.emailedAt < DIRECT_SEND_COOLDOWN_MS
    ) {
      return { ok: false as const, error: "That was just sent to this address. Try again in a moment." };
    }

    const pres = ensureVoucherPresentation(voucher.id, tenantId);
    if (!pres) return { ok: false as const, error: "Voucher not found." };

    const order = orderForVoucher(voucher);
    const site = order
      ? { siteId: order.siteId, siteUrl: order.siteUrl }
      : resolveTenantSiteForVoucher(tenantId);
    const revealUrl = site.siteUrl && pres.viewToken ? `${site.siteUrl}/v/${pres.viewToken}` : null;
    const brand = voucherBrand(tenantId, site.siteId, site.siteUrl);
    const title = voucherTitle({
      kind: voucher.kind,
      valueEur: voucher.valueEur,
      therapyName: therapyName(voucher.therapyId),
    });
    const effectiveMessage = input.message !== undefined ? input.message?.trim() || null : voucher.message;
    const forName = voucher.recipientName?.trim() || voucher.purchaserName;

    const chosenTemplate: "gift" | "copy" =
      input.template ??
      (voucher.recipientName && cleanEmail !== (voucher.purchaserEmail ?? "").trim().toLowerCase() ? "gift" : "copy");

    const rendered =
      chosenTemplate === "gift"
        ? renderGiftEmail({
            brand,
            colourway: pres.colourway,
            fromName: order?.fromName || voucher.purchaserName,
            toName: forName,
            message: effectiveMessage,
            title,
            code: voucher.code,
            expiry: voucher.expiryDate,
            revealUrl,
          })
        : renderCustomerVoucherEmail({
            brand,
            colourway: pres.colourway,
            customerName: voucher.purchaserName,
            forName,
            message: effectiveMessage,
            title,
            code: voucher.code,
            expiry: voucher.expiryDate,
            revealUrl,
          });

    const r = await send(tenantId, { to: cleanEmail, subject: rendered.subject, html: rendered.html });
    if (r.ok) {
      recordVoucherEmailSent(voucher.id, {
        toEmail: cleanEmail,
        message: input.message !== undefined ? effectiveMessage : undefined,
        now,
      });
      await logActivity(
        "voucher.emailed",
        `Voucher ${voucher.code} emailed to ${cleanEmail} (${chosenTemplate === "gift" ? "gift" : "customer copy"})`,
        { voucherId: voucher.id, to: cleanEmail, template: chosenTemplate },
      ).catch((err) => console.error("[vouchers] email activity log failed:", err));
      return { ...r, toEmail: cleanEmail, revealUrl };
    }

    await logActivity(
      "voucher.email_failed",
      `Emailing voucher ${voucher.code} to ${cleanEmail} failed: ${r.error}`,
      { voucherId: voucher.id, to: cleanEmail },
    ).catch((err) => console.error("[vouchers] email failure log failed:", err));
    return r;
  });
}
