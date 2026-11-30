import "server-only";

import { runWithTenant } from "@/lib/db/tenant";
import { logActivity } from "@/lib/queries";
import type { SendResult } from "@/lib/email";
import type { Voucher, VoucherOrder } from "@/lib/db/schema";
import { getWhatsAppBridge } from "@/lib/whatsapp";
import { isWhatsAppConfiguredForTenant } from "@/lib/whatsapp/config";
import { giftChannel, giftWhatsAppText, isDeliveryDue, parseColourway, phoneForDisplay, voucherTitle } from "./model";
import {
  claimDelivery,
  failDelivery,
  getVoucherById,
  getVoucherOrder,
  markDelivered,
  pendingGiftOrders,
  resetDelivery,
  therapyName,
} from "./store";
import { renderGiftEmail, renderReceiptEmail, sendVoucherEmail, voucherBrand, type VoucherMailer } from "./email";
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
        r = await whatsapp.send(tenantId, order.recipientPhone!, giftWhatsAppText({ fromName: order.fromName, businessName: brand.businessName, revealUrl }));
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
