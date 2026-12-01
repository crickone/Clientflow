import "server-only";
import { arrivalToInherit, INHERIT_WINDOW_MS, parseArrival } from "@/lib/arrival";
import { and, desc, eq, gte, isNotNull, ne, or, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { runWithTenant } from "@/lib/db/tenant";
import { activityLog, leads, offerOrders, packages } from "@/lib/db/schema";
import { getCampaign, getCampaignLandingUrl } from "@/lib/campaigns/store";
import { ACCESS_PARAM, getOfferAccessKey } from "./access";
import { cancelSequences, enrolLeadInSequence } from "@/lib/automations/nurture";
import { addToPipeline, upsertLead } from "@/lib/leads";
import { defaultPipelineId, pipelineForCampaign } from "@/lib/pipeline/pipelineRepo";
import { splitFullName } from "@/lib/humanName";
import { findOrCreateClient } from "@/lib/people/clients";
import { firstNamesCompatible } from "@/lib/people/samePersonModel";
import { logActivity } from "@/lib/queries";
import { recordMoney, recordRefund } from "@/lib/money/record";
import { fireTrigger } from "@/lib/automations";
import { notifyOfferSale } from "@/lib/notifications/notify";
import { renderEmailShell, sendEmailForTenant, textToParagraphs, type EmailAttachment } from "@/lib/email";
import { receiptAttachment } from "@/lib/receipts/email";
import { getBusinessProfileForTenant } from "@/lib/businessProfile";
import { getThemeForTenant } from "@/lib/settings";
import type { CheckoutSession } from "@/lib/stripe/api";
import { expiryFor, formatEur, formatUseByDate, splitPrice } from "./model";
import { refundPlan } from "./refundModel";
import { getOffer, getOrder, orderForPaymentIntent, orderForSession, setOrderStatus } from "./store";

/**
 * A paid Stripe Checkout becomes, in the business's own records:
 *  - the client (the same person found by email or phone, else created),
 *  - one session bundle (packages row) per service in the offer, used by the
 *    offer's use-by date, with what was paid split across them,
 *  - one card payment for the order (so revenue reports and the pipeline see
 *    it), with its receipt, through Money recording (lib/money/record.ts),
 *  - a lead on the campaign's board, linked to the client and moved to won,
 *  - a confirmation email to the buyer.
 *
 * Reached from the Stripe webhook AND from the buyer's return to the landing
 * page (whichever is first). The order row is claimed with one conditional
 * UPDATE (pending -> paid) before anything is written, so the two can never
 * both fulfil the same purchase.
 */
export async function fulfilCheckout(
  tenantId: number,
  accountId: string,
  session: CheckoutSession,
): Promise<{ status: "fulfilled" | "already" | "unpaid" | "not_found" | "mismatch"; orderId?: number }> {
  return runWithTenant(tenantId, async () => {
    const order = orderForSession(session.id) ?? (session.client_reference_id ? getOrder(Number(session.client_reference_id)) : null);
    if (!order || order.stripeAccountId !== accountId) return { status: "not_found" as const };
    if (order.status === "paid" || order.status === "refunded") return { status: "already" as const, orderId: order.id };
    if (session.payment_status !== "paid") return { status: "unpaid" as const, orderId: order.id };
    if (session.amount_total !== order.amountCents || (session.currency ?? "").toLowerCase() !== order.currency) {
      console.error(`[offers] amount mismatch on order ${order.id}: paid ${session.amount_total} ${session.currency}, expected ${order.amountCents} ${order.currency}`);
      return { status: "mismatch" as const, orderId: order.id };
    }
    // Claim it. Only one caller gets changes === 1.
    const claimed = db
      .update(offerOrders)
      .set({ status: "paid", paidAt: Date.now(), stripeSessionId: session.id, paymentIntentId: session.payment_intent ?? null })
      .where(sql`${offerOrders.id} = ${order.id} and ${offerOrders.status} in ('pending', 'expired', 'failed')`)
      .run().changes;
    if (claimed !== 1) return { status: "already" as const, orderId: order.id };

    const offer = getOffer(order.offerId);
    const details = session.customer_details ?? {};
    const email = (details.email ?? "").trim().toLowerCase() || null;
    const fullName = (details.name ?? "").trim();
    const phone = (details.phone ?? "").trim();
    const { firstName, lastName } = splitFullName(fullName);

    // The buyer's client record: the same person already on file (same email
    // or phone AND a compatible first name, lib/people), its empty fields
    // filled, else a new one. A partner buying with the other's email has a
    // different first name, so they get their own record and the order is theirs.
    const { client, created: newClient } = findOrCreateClient({ firstName: firstName || "Online", lastName: lastName || "", email, phone });

    const paidAtMs = Date.now();
    const today = new Date(paidAtMs).toLocaleDateString("en-CA", { timeZone: "Europe/Dublin" });
    const packageIds: number[] = [];
    if (offer) {
      const shares = splitPrice(order.amountCents, offer.items.map((i) => i.defaultPriceEur * i.sessions));
      offer.items.forEach((item, idx) => {
        const [pkg] = db
          .insert(packages)
          .values({
            clientId: client!.id,
            therapyId: item.therapyId,
            // One service, one session: the offer's own name says it all ("Black Friday: Swedish massage").
            packageName:
              offer.items.length === 1 && item.sessions === 1 ? offer.title : `${offer.title}: ${item.sessions} x ${item.name}`,
            totalSessions: item.sessions,
            pricePaidEur: shares[idx] / 100,
            purchaseDate: today,
            expiryDate: expiryFor(offer, paidAtMs),
            notes: `Bought online (Stripe ${session.payment_intent ?? session.id}).`,
          })
          .returning({ id: packages.id })
          .all();
        packageIds.push(pkg.id);
      });
    }
    // The order's money through Money recording (lib/money/record.ts): one
    // card payment for the order (the pipeline counts payments, one = won,
    // two = repeat customer, and one purchase is one payment; the per-bundle
    // split lives on each bundle's price_paid_eur), then the buyer's lead card
    // below, then the order's one receipt (never a second one for its payment
    // row), the activity entry, the lead's move to won and the Meta Purchase
    // event (our lead id as external_id, as on their Lead event).
    const campaign = offer?.campaignId ? getCampaign(offer.campaignId) : null;
    await recordMoney(
      {
        kind: "online_order",
        clientId: client.id,
        orderId: order.id,
        offerTitle: offer?.title ?? null,
        packageId: packageIds[0] ?? null,
        amountCents: order.amountCents,
        currency: order.currency,
        stripeRef: session.payment_intent ?? session.id,
        buyer: { label: fullName || email || "Someone", email, phone: phone || null, firstName: firstName || null, lastName: lastName || null },
      },
      {
        afterWrite: ({ paymentIds }) => {
          // A buyer back on a later visit (the "Checkout not finished" email, a saved
          // link) pays with no record of the ad: the order keeps the earlier visit's.
          const inherited = email ? arrivalToInherit(parseArrival(order.arrival), earlierArrivals(email, order.id, paidAtMs), paidAtMs) : null;
          const arrival = inherited ?? parseArrival(order.arrival);

          db.update(offerOrders)
            .set({
              clientId: client.id,
              email,
              name: fullName || null,
              phone: phone || null,
              packageIdsJson: JSON.stringify(packageIds),
              paymentId: paymentIds[0],
              ...(inherited ? { arrival: JSON.stringify(inherited) } : {}),
            })
            .where(eq(offerOrders.id, order.id))
            .run();

          // The campaign's board: a lead for the buyer, linked to the client, so
          // the payment just recorded moves it to won.
          try {
            const pipelineId = campaign ? pipelineForCampaign(campaign.id)?.id ?? null : null;
            const boughtNote = `Bought ${offer?.title ?? "an offer"} online for ${formatEur(order.amountCents)}.`;
            // One card per person: a buyer already on this board (an earlier
            // purchase, or a lead with the same email) gets their card updated, not
            // a second card that never moves (two orders made two cards before).
            const sameBoard = pipelineId ?? defaultPipelineId();
            // A lead with the buyer's email counts only when it is the same person
            // (a compatible first name, lib/people): a partner's card is not theirs.
            const already = db
              .select({ id: leads.id, notes: leads.notes, inboxOnly: leads.inboxOnly, clientId: leads.clientId, firstName: leads.firstName })
              .from(leads)
              .where(
                and(
                  eq(leads.pipelineId, sameBoard),
                  email ? or(eq(leads.clientId, client.id), sql`lower(${leads.email}) = ${email}`) : eq(leads.clientId, client.id),
                ),
              )
              .orderBy(sql`${leads.clientId} = ${client.id} desc`, desc(leads.id))
              .all()
              .find((l) => l.clientId === client.id || (l.clientId == null && firstNamesCompatible(l.firstName, client.firstName)));
            let leadId: number;
            if (already) {
              leadId = already.id;
              db.update(leads)
                .set({ clientId: client.id, notes: already.notes ? `${already.notes}\n${boughtNote}` : boughtNote, updatedAt: new Date() })
                .where(eq(leads.id, leadId))
                .run();
              // A buyer who had only written to the Inbox is a customer now: on the board.
              if (already.inboxOnly) addToPipeline(leadId, "system");
            } else {
              const { lead } = upsertLead({
                source: "offer",
                sourceLeadId: `offer:${order.id}`,
                campaign: campaign?.name ?? offer?.title ?? "Online offer",
                pipelineId,
                fullName: fullName || null,
                email,
                phone: phone || null,
                notes: boughtNote,
                arrival,
              });
              leadId = lead.id;
              db.update(leads).set({ clientId: client.id }).where(eq(leads.id, leadId)).run();
            }
            // They bought: an earlier unfinished checkout of theirs stops chasing them.
            if (email) {
              for (const a of db.select({ id: leads.id }).from(leads).where(sql`${leads.source} = 'checkout' and lower(${leads.email}) = ${email}`).all()) {
                cancelSequences(a.id, ["checkout_abandoned"]);
              }
            }
            return { leadId };
          } catch (err) {
            console.error("[offers] lead update failed", err);
            return { moveLead: false };
          }
        },
      },
    );
    // A buyer who was not a client yet gets the "New client" automation, as a client added on the screen does.
    if (newClient) await fireTrigger("new_client_created", client.id);
    // Only this caller won the claim above, so the admins hear about it once.
    notifyOfferSale({
      orderId: order.id,
      title: offer?.title ?? "Online offer",
      cents: order.amountCents,
      buyer: fullName || email || "Online buyer",
      clientId: client.id,
    });

    // The PDF is only made when there is a confirmation email to attach it to.
    if (email && offer) {
      void receiptAttachment(tenantId, { kind: "offer_order", id: order.id })
        .then((pdf) => sendConfirmation(tenantId, email, firstName || fullName || "", offer.title, offer.items, expiryFor(offer, paidAtMs), order.amountCents, pdf))
        .catch((err) => console.error("[offers] confirmation email failed", err));
    }
    return { status: "fulfilled" as const, orderId: order.id };
  });
}

/**
 * The same buyer's earlier checkout leads and orders that carry an arrival,
 * from the last 30 days (lib/arrival.ts arrivalToInherit picks one). Email
 * is already lowercased.
 */
function earlierArrivals(email: string, orderId: number, now: number): Array<{ arrival: string | null; at: number }> {
  const since = now - INHERIT_WINDOW_MS;
  const fromLeads = db
    .select({ arrival: leads.arrival, at: leads.createdAt })
    .from(leads)
    .where(and(eq(leads.source, "checkout"), sql`lower(${leads.email}) = ${email}`, isNotNull(leads.arrival), gte(leads.createdAt, new Date(since))))
    .all()
    .map((r) => ({ arrival: r.arrival, at: r.at.getTime() }));
  const fromOrders = db
    .select({ arrival: offerOrders.arrival, at: offerOrders.createdAt })
    .from(offerOrders)
    .where(and(ne(offerOrders.id, orderId), sql`lower(${offerOrders.email}) = ${email}`, isNotNull(offerOrders.arrival), gte(offerOrders.createdAt, since)))
    .all();
  return [...fromLeads, ...fromOrders];
}

/**
 * Stripe refunded some or all of the payment. `amountRefundedCents` is the
 * charge's total refunded so far (Stripe's `amount_refunded`), so a repeat
 * webhook changes nothing (lib/offers/refundModel.ts).
 *  - Full: the order is refunded, its bundles stop being usable and its
 *    payment row is deleted, so the sale is in no revenue figure.
 *  - Partial: the order stays paid with `refunded_cents` set, its payment is
 *    lowered to what was kept, and its bundles stay on.
 * Returns whether anything changed.
 */
export function refundOrder(tenantId: number, paymentIntentId: string, amountRefundedCents: number): boolean {
  return runWithTenant(tenantId, () => {
    const order = orderForPaymentIntent(paymentIntentId);
    if (!order || order.status !== "paid") return false;
    const plan = refundPlan(order.amountCents, order.refundedCents, amountRefundedCents);
    if (plan.kind === "none") return false;
    // The payment, the activity entry and the lead's move out of won: Money
    // recording (lib/money/record.ts). The order's own state moves in the same
    // transaction as its payment.
    return recordRefund(
      { kind: "online_order_refund", order, plan, board: () => buyerBoard(order.offerId) },
      {
        inTransaction: (tx) => {
          // Claim this step: only one caller moves refunded_cents on from what it read.
          const claimed = tx
            .update(offerOrders)
            .set(plan.kind === "full" ? { status: "refunded", refundedAt: Date.now(), refundedCents: plan.refundedCents } : { refundedCents: plan.refundedCents })
            .where(and(eq(offerOrders.id, order.id), eq(offerOrders.status, "paid"), eq(offerOrders.refundedCents, order.refundedCents)))
            .run().changes;
          if (claimed !== 1) return false;
          if (plan.kind === "full") {
            const ids: number[] = JSON.parse(order.packageIdsJson ?? "[]");
            for (const id of ids) tx.update(packages).set({ isActive: false }).where(eq(packages.id, id)).run();
          }
          return true;
        },
      },
    );
  });
}

/** The board an offer's buyers are on: its campaign's, else the default. */
function buyerBoard(offerId: number): number {
  const offer = getOffer(offerId);
  const campaign = offer?.campaignId ? getCampaign(offer.campaignId) : null;
  return (campaign ? pipelineForCampaign(campaign.id)?.id ?? null : null) ?? defaultPipelineId();
}

export function expireOrder(tenantId: number, sessionId: string): void {
  runWithTenant(tenantId, () => {
    const order = orderForSession(sessionId);
    if (order) setOrderStatus(order.id, "expired", ["pending"]);
  });
}

/**
 * Someone who gave their details at checkout but never paid (Stripe expired
 * the session): a lead on the campaign's board, and the "Checkout not
 * finished" sequence with a link back to the offer, if the business has it
 * switched on. Nothing for someone who has since bought the offer. Fail-soft.
 */
export async function recoverAbandonedCheckout(tenantId: number, session: CheckoutSession): Promise<void> {
  const details = session.customer_details ?? {};
  const email = (details.email ?? "").trim().toLowerCase() || null;
  const phone = (details.phone ?? "").trim() || null;
  if (!email && !phone) return;
  try {
    await runWithTenant(tenantId, async () => {
      const order = orderForSession(session.id);
      if (!order || order.status === "paid") return;
      const offer = getOffer(order.offerId);
      if (!offer) return;
      if (email && db.select({ id: offerOrders.id }).from(offerOrders).where(sql`${offerOrders.offerId} = ${offer.id} and ${offerOrders.status} = 'paid' and lower(${offerOrders.email}) = ${email}`).get()) return;
      // A repeat of this order's expiry (Stripe retries a webhook) changes nothing.
      if (abandonedCheckoutLogged(order.id)) return;
      const campaign = offer.campaignId ? getCampaign(offer.campaignId) : null;
      const { lead } = upsertLead({
        source: "checkout",
        sourceLeadId: `checkout:${offer.id}:${email ?? phone}`,
        campaign: campaign?.name ?? offer.title,
        pipelineId: campaign ? pipelineForCampaign(campaign.id)?.id ?? null : null,
        fullName: (details.name ?? "").trim() || null,
        email,
        phone,
        notes: `Started checkout for ${offer.title} (${formatEur(order.amountCents)}) but did not pay.`,
        arrival: parseArrival(order.arrival),
      });
      // Every unfinished order gets the follow-up: a new lead, the same person
      // already a lead (any card, open or reopened: created false, samePerson
      // true), or someone who left this offer's checkout before (found by the
      // checkout id, samePerson false). A sequence still running is not
      // started twice (ifNotActive).
      let offerLink: string | null = null;
      if (campaign) {
        const url = await getCampaignLandingUrl(campaign.slug);
        const key = getOfferAccessKey(campaign.id);
        offerLink = url ? (key ? `${url}${url.includes("?") ? "&" : "?"}${ACCESS_PARAM}=${encodeURIComponent(key)}` : url) : null;
      }
      enrolLeadInSequence(lead, "checkout_abandoned", { offerName: offer.title, offerLink: offerLink ?? "" });
      await logActivity("offer_checkout_abandoned", `${lead.firstName || email || phone} started checkout for ${offer.title} but did not pay`, { leadId: lead.id, orderId: order.id });
    });
  } catch (err) {
    console.error(`[offers] abandoned checkout follow-up for tenant ${tenantId} failed:`, err);
  }
}

/** True when this order's unfinished checkout was already followed up (its activity entry). */
function abandonedCheckoutLogged(orderId: number): boolean {
  return (
    db
      .select({ id: activityLog.id })
      .from(activityLog)
      .where(and(eq(activityLog.type, "offer_checkout_abandoned"), sql`json_extract(${activityLog.meta}, '$.orderId') = ${orderId}`))
      .get() != null
  );
}

async function sendConfirmation(
  tenantId: number,
  to: string,
  firstName: string,
  title: string,
  items: { sessions: number; name: string }[],
  expiry: string,
  amountCents: number,
  receipt: EmailAttachment | null = null,
) {
  const business = getBusinessProfileForTenant(tenantId);
  const accent = getThemeForTenant(tenantId).accent;
  const useBy = formatUseByDate(expiry);
  const list = items.map((i) => `<li style="margin:0 0 4px;">${i.sessions} x ${escapeHtml(i.name)}</li>`).join("");
  const contact = [business.phone && `call ${escapeHtml(business.phone)}`, business.email && `email ${escapeHtml(business.email)}`].filter(Boolean).join(" or ");
  const bodyHtml = `
    ${textToParagraphs(`${firstName ? `Hi ${firstName}, thanks` : "Thanks"} for buying ${title}. You paid ${formatEur(amountCents)}.`)}
    <p style="margin:0 0 6px;font-weight:600;">What's included</p>
    <ul style="margin:0 0 16px;padding-left:18px;">${list}</ul>
    ${textToParagraphs(`Use your sessions by ${useBy}.${contact ? ` To book, ${contact}.` : ""}`)}
    ${receipt ? textToParagraphs("Your receipt is attached.") : ""}`;
  const html = renderEmailShell({ businessName: business.businessName, accent, heading: "Your purchase", bodyHtml, footer: `Sent by ${business.businessName}.` });
  return sendEmailForTenant(tenantId, { to, subject: `Your ${title}`, html, ...(receipt ? { attachments: [receipt] } : {}) });
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
