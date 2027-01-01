import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { runWithTenant } from "@/lib/db/tenant";
import { activityLog, giftVouchers, leads, leadSourceRefs, voucherOrders, type Voucher, type VoucherOrder } from "@/lib/db/schema";
import { getBusinessProfileForTenant } from "@/lib/businessProfile";
import { formatRegionalMoney, regionalDateIso } from "@/lib/locale/region";
import { getTenantRegionFor } from "@/lib/locale/regionStore";
import { cancelSequences, enrolLeadInSequence } from "@/lib/automations/nurture";
import { activeVoucherCampaign } from "@/lib/campaigns/scoreboardData";
import { enquiryArrived } from "@/lib/leads/intake";
import { WON_ROLES } from "@/lib/pipeline/roles";
import { currentStageRecord, leadIdForClient, writeStageId } from "@/lib/pipeline/stage";
import { resolveStageIdByRole } from "@/lib/pipeline/stageRepo";
import { stopLeadSequenceWorkflowRuns, stopWorkflowRunsForContact } from "@/lib/workflows/engine";
import { emitWorkflowEvent } from "@/lib/workflows/events";
import { logActivity } from "@/lib/queries";
import { notifyVoucherSale } from "@/lib/notifications/notify";
import type { CheckoutSession } from "@/lib/stripe/api";
import { codePrefix, dublinDate, expiryDate, voucherTitle } from "./model";
import {
  cancelVoucher,
  getStoreSettings,
  getVoucherById,
  getVoucherOrder,
  markDelivered,
  failDelivery,
  newViewToken,
  newVoucherCode,
  setVoucherOrderStatus,
  therapyName,
  voucherOrderForPaymentIntent,
  voucherPeople,
  voucherOrderForSession,
} from "./store";
import { sendVoucherEmail, type VoucherMailer } from "./email";
import { deliverGift, sendReceipt, voucherWhatsApp, type VoucherWhatsApp } from "./deliver";
import { recordMoney } from "@/lib/money/record";
import { queueVoucherPurchase } from "@/lib/facebook/capi";
import { externalIdFor } from "@/lib/facebook/capiModel";
import { arrivalToInherit, parseArrival } from "@/lib/arrival";
import { findEarlierArrivals } from "@/lib/arrivalInherit";

export type FulfilStatus = "fulfilled" | "already" | "unpaid" | "not_found" | "mismatch";

/**
 * A paid Checkout becomes a gift voucher. Reached from the Stripe webhook AND
 * from the buyer's return to /vouchers, whichever is first. The order is
 * claimed with one conditional UPDATE (pending/expired -> paid) inside the
 * same transaction that writes the voucher, so the two callers can never
 * both make one, and a claim never stands without its voucher.
 *
 * Then: the buyer's receipt (always, with the voucher link), and the gift
 * email at once when the buyer chose "now". A dated gift is left for the
 * dispatch ticker (deliver.ts).
 */
export async function fulfilVoucherCheckout(
  tenantId: number,
  accountId: string,
  session: CheckoutSession,
  send: VoucherMailer = sendVoucherEmail,
  now = Date.now(),
  whatsapp: VoucherWhatsApp = voucherWhatsApp,
): Promise<{ status: FulfilStatus; orderId?: number; voucherId?: number }> {
  return runWithTenant(tenantId, async () => {
    const order =
      voucherOrderForSession(session.id) ?? (session.client_reference_id ? getVoucherOrder(Number(session.client_reference_id)) : null);
    if (!order || order.stripeAccountId !== accountId) return { status: "not_found" as const };
    if (order.status === "paid" || order.status === "refunded") return { status: "already" as const, orderId: order.id, voucherId: order.giftVoucherId ?? undefined };
    if (session.payment_status !== "paid") return { status: "unpaid" as const, orderId: order.id };
    const region = getTenantRegionFor(tenantId);
    const expectedCurrency = region.currency.toLowerCase();
    if (session.amount_total !== order.valueCents || (session.currency ?? "").toLowerCase() !== expectedCurrency) {
      console.error(`[vouchers] amount mismatch on order ${order.id}: paid ${session.amount_total} ${session.currency}, expected ${order.valueCents} ${expectedCurrency}`);
      try {
        await logActivity(
          "voucher_payment_mismatch",
          `Voucher order ${order.id} was paid ${session.amount_total} ${(session.currency ?? "").toLowerCase()} (minor units) but expected ${order.valueCents} ${expectedCurrency} (minor units). No voucher was made. Check it in Stripe.`,
          { orderId: order.id, paidCents: session.amount_total, paidCurrency: session.currency, expectedCents: order.valueCents, expectedCurrency },
        );
      } catch (err) {
        console.error("[vouchers] mismatch log failed", err);
      }
      return { status: "mismatch" as const, orderId: order.id };
    }

    const today = regionalDateIso(now, region);
    const years = getStoreSettings().expiryYears;
    const prefix = codePrefix(getBusinessProfileForTenant(tenantId).businessName);
    const voucher = db.transaction((tx): Voucher | null => {
      const claimed = tx
        .update(voucherOrders)
        .set({ status: "paid", paidAt: now, stripeSessionId: session.id, paymentIntentId: session.payment_intent ?? null })
        .where(and(eq(voucherOrders.id, order.id), inArray(voucherOrders.status, ["pending", "expired", "failed"])))
        .run().changes;
      if (claimed !== 1) return null;
      // Linked to the clients they already are, never to a new one.
      const people = voucherPeople(
        {
          buyerName: order.buyerName,
          buyerEmail: order.buyerEmail,
          buyerPhone: order.buyerPhone,
          recipientName: order.recipientName,
          recipientEmail: order.recipientEmail,
          recipientPhone: order.recipientPhone,
        },
        tx,
      );
      const [v] = tx
        .insert(giftVouchers)
        .values({
          code: newVoucherCode(prefix),
          purchaserName: order.fromName,
          purchaserEmail: order.buyerEmail,
          purchaserPhone: order.buyerPhone,
          purchaserClientId: people.purchaserClientId,
          recipientName: order.recipientName,
          recipientPhone: order.recipientPhone,
          recipientClientId: people.recipientClientId,
          therapyId: order.therapyId,
          valueEur: order.valueCents / 100,
          balanceEur: order.valueCents / 100,
          isRedeemed: false,
          purchaseDate: today,
          expiryDate: expiryDate(today, years),
          source: "online",
          kind: order.kind,
          voucherOrderId: order.id,
          message: order.message,
          colourway: order.colourway,
          viewToken: newViewToken(),
        })
        .returning()
        .all();
      tx.update(voucherOrders).set({ giftVoucherId: v!.id }).where(eq(voucherOrders.id, order.id)).run();
      return v!;
    });
    if (!voucher) return { status: "already" as const, orderId: order.id };
    // The sale's receipt is issued now, with its activity entry (lib/money/record.ts,
    // fail-soft, so neither stops the receipt and gift emails); its PDF rides on the buyer's email below.
    await recordMoney({
      kind: "online_voucher_sale",
      orderId: order.id,
      voucherId: voucher.id,
      buyerName: order.buyerName,
      recipientName: order.recipientName,
      title: voucherTitle({ kind: order.kind, valueEur: order.valueCents / 100, therapyName: therapyName(order.therapyId) }),
    });

    const paidBeforeInherit = getVoucherOrder(order.id)!;
    // A returning buyer (from an abandoned-checkout email, Meta Lead Ad, or
    // earlier website visit) inherits their latest traced arrival within 30 days.
    try {
      const inherited = arrivalToInherit(
        parseArrival(paidBeforeInherit.arrival),
        findEarlierArrivals({
          email: paidBeforeInherit.buyerEmail,
          phone: paidBeforeInherit.buyerPhone,
          clientId: voucher.purchaserClientId,
          excludeVoucherOrderId: paidBeforeInherit.id,
          now,
        }),
        now,
      );
      if (inherited) {
        db.update(voucherOrders)
          .set({ arrival: JSON.stringify(inherited) })
          .where(eq(voucherOrders.id, paidBeforeInherit.id))
          .run();
      }
    } catch (err) {
      console.error(`[vouchers] arrival inherit for order #${order.id} failed:`, err);
    }

    const paid = getVoucherOrder(order.id)!;
    // If an active voucher-store campaign is running (e.g. Christmas Gift Vouchers),
    // quietly place the buyer into that campaign board's Sale column and cancel any
    // unfinished-checkout chase sequence. Fail-soft: never delays receipt or gift emails.
    const { leadId: voucherLeadId } = await recordVoucherSaleOnCampaignBoard(paid, voucher, now);

    const voucherTitleText = voucherTitle({
      kind: order.kind,
      valueEur: order.valueCents / 100,
      therapyName: therapyName(order.therapyId),
    });
    await emitWorkflowEvent({
      type: "offer.purchased",
      clientId: voucher.purchaserClientId ?? null,
      leadId:
        voucherLeadId ??
        (voucher.purchaserClientId != null ? leadIdForClient(voucher.purchaserClientId) : null),
      contactName: order.buyerName,
      contactEmail: order.buyerEmail,
      contactPhone: order.buyerPhone,
      entityKey: `voucher_order:${order.id}`,
      context: {
        offerName: `${voucherTitleText} gift voucher`,
        amount: formatRegionalMoney(order.valueCents, region),
        webhook: {
          kind: "voucher",
          orderId: order.id,
          voucherId: voucher.id,
          voucherCode: voucher.code,
          name: order.buyerName,
          email: order.buyerEmail,
          phone: order.buyerPhone,
          recipientName: order.recipientName,
        },
      },
    });

    // Only this caller won the claim above, so the admins hear about it once.
    notifyVoucherSale({
      orderId: order.id,
      title: order.kind === "treatment" ? `Gift voucher for ${therapyName(order.therapyId) || "a treatment"}` : "Gift voucher",
      cents: order.valueCents,
      buyer: order.buyerName,
      code: voucher.code,
    });

    // Server-side Meta Conversions API Purchase (consented buyers only; never exposes the thank-you URL or gift link).
    const buyerParts = order.buyerName.trim().split(/\s+/);
    queueVoucherPurchase({
      tenantId,
      siteId: paid.siteId,
      orderId: order.id,
      valueCents: order.valueCents,
      currency: region.currency,
      contentName: voucherTitle({ kind: order.kind, valueEur: order.valueCents / 100, therapyName: therapyName(order.therapyId) }),
      person: {
        email: order.buyerEmail,
        phone: order.buyerPhone,
        firstName: buyerParts[0] || null,
        lastName: buyerParts.length > 1 ? buyerParts.slice(1).join(" ") : null,
        ...(voucher.purchaserClientId ? { externalId: externalIdFor(tenantId, "client", voucher.purchaserClientId) } : {}),
      },
    });

    const receipt = await sendReceipt(tenantId, paid, voucher, send, whatsapp);
    if (paid.deliverTo === "buyer") {
      // Sent to the buyer: the receipt IS the delivery.
      if (receipt.ok) markDelivered(paid.id, now);
      else failDelivery(paid.id, receipt.error);
    } else if (paid.deliverOn === null) {
      await deliverGift(tenantId, paid.id, send, now, whatsapp);
    }
    return { status: "fulfilled" as const, orderId: order.id, voucherId: voucher.id };
  });
}

export function expireVoucherOrder(tenantId: number, sessionId: string): void {
  runWithTenant(tenantId, () => {
    const order = voucherOrderForSession(sessionId);
    if (order) setVoucherOrderStatus(order.id, "expired", ["pending"]);
  });
}

const RECENT_PAID_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Place a paid online voucher buyer quietly into the active voucher campaign
 * board's Sale column (if a voucher-store campaign is currently active), and
 * cancel any checkout-abandoned follow-up sequence for their email. Fail-soft.
 */
export async function recordVoucherSaleOnCampaignBoard(
  order: VoucherOrder,
  voucher: Pick<Voucher, "id" | "code" | "purchaserClientId">,
  now = Date.now(),
): Promise<{ leadId: number | null }> {
  try {
    const email = order.buyerEmail.trim().toLowerCase() || null;
    const paidAt = order.paidAt ?? now;
    const title = voucherTitle({ kind: order.kind, valueEur: order.valueCents / 100, therapyName: therapyName(order.therapyId) });
    const campaign = activeVoucherCampaign(paidAt);
    let leadId: number | null = null;
    if (campaign) {
      const { lead } = await enquiryArrived({
        channel: "voucher_sale",
        orderId: order.id,
        campaignId: campaign.id,
        campaign: campaign.name,
        clientId: voucher.purchaserClientId ?? null,
        person: {
          fullName: order.buyerName,
          email,
          phone: order.buyerPhone,
        },
        notes: `Bought a ${title} gift voucher online for ${order.recipientName} (${voucher.code}).`,
        arrival: parseArrival(order.arrival),
        at: paidAt,
      });
      leadId = lead.id;
    }
    if (email) {
      for (const a of db
        .select({ id: leads.id })
        .from(leads)
        .where(sql`${leads.source} = 'checkout' and lower(${leads.email}) = ${email}`)
        .all()) {
        cancelSequences(a.id, ["checkout_abandoned"]);
        try {
          stopWorkflowRunsForContact({ leadId: a.id }, "stopOnPurchased", "Completed voucher purchase");
          stopLeadSequenceWorkflowRuns(a.id, "Completed voucher purchase", { only: ["checkout_abandoned"] });
        } catch (err) {
          console.error(`[vouchers] could not stop checkout workflow runs for lead #${a.id}:`, err);
        }
      }
      if (leadId != null) {
        cancelSequences(leadId, ["checkout_abandoned"]);
        try {
          stopWorkflowRunsForContact({ leadId }, "stopOnPurchased", "Completed voucher purchase");
          stopLeadSequenceWorkflowRuns(leadId, "Completed voucher purchase", { only: ["checkout_abandoned"] });
        } catch (err) {
          console.error(`[vouchers] could not stop checkout workflow runs for lead #${leadId}:`, err);
        }
      }
    }
    return { leadId };
  } catch (err) {
    console.error(`[vouchers] campaign board update for order #${order.id} failed:`, err);
    return { leadId: null };
  }
}

/**
 * Someone who filled out their details on `/vouchers` and opened Stripe but
 * never paid (Stripe expired the session): add them to the active voucher
 * campaign board (else the default board) as a checkout lead and enrol in the
 * "Checkout not finished" sequence pointing back to `/vouchers` if enabled.
 * Skips anyone who already finished buying a voucher around the same time.
 * Fail-soft.
 */
export async function recoverAbandonedVoucherCheckout(tenantId: number, session: CheckoutSession): Promise<void> {
  try {
    await runWithTenant(tenantId, async () => {
      const order =
        voucherOrderForSession(session.id) ?? (session.client_reference_id ? getVoucherOrder(Number(session.client_reference_id)) : null);
      if (!order || order.status === "paid") return;
      const email = order.buyerEmail.trim().toLowerCase() || null;
      const phone = order.buyerPhone?.trim() || null;
      if (!email && !phone) return;
      // If they came back and paid for a voucher around this checkout, don't chase them.
      if (
        email &&
        db
          .select({ id: voucherOrders.id })
          .from(voucherOrders)
          .where(
            sql`${voucherOrders.status} = 'paid' and lower(${voucherOrders.buyerEmail}) = ${email} and coalesce(${voucherOrders.paidAt}, ${voucherOrders.createdAt}) >= ${order.createdAt - RECENT_PAID_WINDOW_MS}`,
          )
          .get()
      ) {
        return;
      }
      if (abandonedVoucherCheckoutLogged(order.id)) return;
      const title = voucherTitle({ kind: order.kind, valueEur: order.valueCents / 100, therapyName: therapyName(order.therapyId) });
      const campaign = activeVoucherCampaign(order.createdAt);
      const { lead } = await enquiryArrived({
        channel: "voucher_checkout",
        orderId: order.id,
        campaignId: campaign?.id ?? null,
        campaign: campaign?.name ?? "Online gift voucher",
        person: { fullName: order.buyerName, email, phone },
        notes: `Started buying a ${title} gift voucher online for ${order.recipientName} but did not pay.`,
        arrival: parseArrival(order.arrival),
      });
      const voucherLink = `${order.siteUrl.replace(/\/+$/, "")}/vouchers`;
      enrolLeadInSequence(lead, "checkout_abandoned", { offerName: `${title} gift voucher`, offerLink: voucherLink });
      await emitWorkflowEvent({
        type: "checkout.abandoned",
        leadId: lead.id,
        entityKey: `voucher_order:${order.id}`,
        context: {
          offerName: `${title} gift voucher`,
          offerLink: voucherLink,
          amount: formatRegionalMoney(order.valueCents, getTenantRegionFor(tenantId)),
        },
      });
      await logActivity(
        "voucher_checkout_abandoned",
        `${lead.firstName || email || phone} started buying a ${title} gift voucher but did not pay`,
        { leadId: lead.id, orderId: order.id },
      );
    });
  } catch (err) {
    console.error(`[vouchers] abandoned checkout follow-up for tenant ${tenantId} failed:`, err);
  }
}

function abandonedVoucherCheckoutLogged(orderId: number): boolean {
  return (
    db
      .select({ id: activityLog.id })
      .from(activityLog)
      .where(and(eq(activityLog.type, "voucher_checkout_abandoned"), sql`json_extract(${activityLog.meta}, '$.orderId') = ${orderId}`))
      .get() != null
  );
}

/** Move a refunded voucher buyer's card out of Sale -> Lost when they have no other paid voucher. */
function moveRefundedVoucherBuyerOutOfWon(order: VoucherOrder): void {
  try {
    const email = order.buyerEmail.trim().toLowerCase();
    if (
      email &&
      db
        .select({ id: voucherOrders.id })
        .from(voucherOrders)
        .where(sql`${voucherOrders.id} <> ${order.id} and ${voucherOrders.status} = 'paid' and lower(${voucherOrders.buyerEmail}) = ${email}`)
        .get()
    ) {
      return;
    }
    const sourceId = `voucher:${order.id}`;
    const direct = db
      .select({ id: leads.id, pipelineId: leads.pipelineId })
      .from(leads)
      .where(and(eq(leads.source, "voucher"), eq(leads.sourceLeadId, sourceId)))
      .get();
    const refLeadId =
      direct?.id ??
      db
        .select({ leadId: leadSourceRefs.leadId })
        .from(leadSourceRefs)
        .where(and(eq(leadSourceRefs.source, "voucher"), eq(leadSourceRefs.sourceLeadId, sourceId)))
        .get()?.leadId;
    if (refLeadId == null) return;
    const lead = direct ?? db.select({ id: leads.id, pipelineId: leads.pipelineId }).from(leads).where(eq(leads.id, refLeadId)).get();
    if (!lead) return;
    const cur = currentStageRecord(lead.id);
    if (!cur?.role || !WON_ROLES.has(cur.role)) return;
    const lostId = resolveStageIdByRole("lost", lead.pipelineId);
    if (lostId == null) return;
    writeStageId(lead.id, lostId, "Lead moved to Lost: the gift voucher order was refunded", "system", { startFlow: false });
  } catch (err) {
    console.error(`[vouchers] lead move after refund for order #${order.id} failed:`, err);
  }
}

/**
 * Stripe refunded a payment. False when it wasn't a voucher order (the
 * caller then tries the offer orders). An unused voucher is cancelled; a
 * part-used one is left as it is and flagged for staff, because the money
 * already spent on it can't be taken back by cancelling.
 */
export function refundVoucherOrder(tenantId: number, paymentIntentId: string, now = Date.now()): boolean {
  return runWithTenant(tenantId, () => {
    const order = voucherOrderForPaymentIntent(paymentIntentId);
    if (!order) return false;
    if (!setVoucherOrderStatus(order.id, "refunded", ["paid"])) return true;
    const v = order.giftVoucherId ? getVoucherById(order.giftVoucherId) : null;
    if (!v) return true;
    if (Math.round(v.balanceEur * 100) >= Math.round(v.valueEur * 100)) {
      cancelVoucher(v.id, now);
      moveRefundedVoucherBuyerOutOfWon(order);
      void logActivity("voucher_refund", `Voucher ${v.code} was refunded in Stripe and has been cancelled.`, { orderId: order.id, voucherId: v.id }).catch((err) => console.error("[vouchers] refund log failed", err));
    } else {
      void logActivity("voucher_refund_part_used", `Voucher ${v.code} was refunded in Stripe after part of it was used. Check it with the buyer.`, {
        orderId: order.id,
        voucherId: v.id,
      }).catch((err) => console.error("[vouchers] refund log failed", err));
    }
    return true;
  });
}
