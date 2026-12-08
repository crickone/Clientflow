import { NextResponse, type NextRequest } from "next/server";

import { verifyStripeSignature } from "@/lib/stripe/encode";
import { tenantForStripeAccount, updateStripeAccountStatus, removeStripeConnection } from "@/lib/stripe/connection";
import {
  stripeEnv,
  type CheckoutSession,
  type StripeAccount,
  type StripeInvoice,
  type StripeSubscription,
} from "@/lib/stripe/api";
import {
  handleMembershipCheckoutCompleted,
  handleMembershipInvoiceFailed,
  handleMembershipInvoicePaid,
  handleMembershipSubscriptionDeleted,
  handleMembershipSubscriptionUpdated,
} from "@/lib/stripe/memberships";
import { expireOrder, fulfilCheckout, recoverAbandonedCheckout, refundOrder } from "@/lib/offers/fulfil";
import { stripeRefundedCents } from "@/lib/offers/refundModel";
import { expireVoucherOrder, fulfilVoucherCheckout, recoverAbandonedVoucherCheckout, refundVoucherOrder } from "@/lib/vouchers/fulfil";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 512 * 1024;

/**
 * Stripe Connect webhook: events from every connected business's account
 * arrive here, each naming its account. Public route (middleware allow-list);
 * the Stripe-Signature check against STRIPE_WEBHOOK_SECRET is what makes it
 * safe. Answers 200 for anything verified, even events we ignore, so Stripe
 * doesn't retry them; 400 only for a bad signature.
 */
export async function POST(req: NextRequest) {
  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) return NextResponse.json({ ok: false }, { status: 413 });
  if (!verifyStripeSignature(raw, req.headers.get("stripe-signature"), stripeEnv("STRIPE_WEBHOOK_SECRET"))) {
    return NextResponse.json({ ok: false, error: "Bad signature." }, { status: 400 });
  }
  let event: { id?: string; type?: string; account?: string; data?: { object?: Record<string, unknown> } };
  try {
    event = JSON.parse(raw);
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  const eventId =
    typeof event.id === "string" && event.id
      ? event.id
      : `evt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const account = event.account ?? "";
  const tenantId = account ? tenantForStripeAccount(account) : null;
  const obj = event.data?.object ?? {};
  if (!tenantId) return NextResponse.json({ ok: true, ignored: "unknown account" });
  // Gym memberships carry kind=gym_membership (lib/stripe/memberships), gift
  // vouchers carry kind=voucher (lib/vouchers); everything else is an offer.
  const meta = (obj.metadata ?? {}) as Record<string, unknown>;
  const isGymMembership = meta.kind === "gym_membership";
  const isVoucher = meta.kind === "voucher";

  try {
    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded":
        if (isGymMembership) {
          await handleMembershipCheckoutCompleted(
            tenantId,
            account,
            obj as unknown as CheckoutSession,
            eventId,
          );
        } else if (isVoucher) {
          await fulfilVoucherCheckout(tenantId, account, obj as unknown as CheckoutSession);
        } else {
          await fulfilCheckout(tenantId, account, obj as unknown as CheckoutSession);
        }
        break;
      case "checkout.session.expired":
        if (isGymMembership) break;
        if (isVoucher) {
          expireVoucherOrder(tenantId, String(obj.id ?? ""));
          await recoverAbandonedVoucherCheckout(tenantId, obj as unknown as CheckoutSession);
          break;
        }
        expireOrder(tenantId, String(obj.id ?? ""));
        // Gave their details but never paid: a lead, and the follow-up if switched on.
        await recoverAbandonedCheckout(tenantId, obj as unknown as CheckoutSession);
        break;
      case "invoice.paid":
        await handleMembershipInvoicePaid(
          tenantId,
          account,
          obj as unknown as StripeInvoice,
          eventId,
        );
        break;
      case "invoice.payment_failed":
        await handleMembershipInvoiceFailed(tenantId, obj as unknown as StripeInvoice, eventId);
        break;
      case "customer.subscription.updated":
        await handleMembershipSubscriptionUpdated(
          tenantId,
          obj as unknown as StripeSubscription,
          eventId,
        );
        break;
      case "customer.subscription.deleted":
        await handleMembershipSubscriptionDeleted(
          tenantId,
          obj as unknown as StripeSubscription,
          eventId,
        );
        break;
      case "charge.refunded": {
        const pi = typeof obj.payment_intent === "string" ? obj.payment_intent : "";
        // A charge may not carry the payment's metadata, so a voucher order is
        // found by its payment id; anything that isn't one is an offer order.
        // Vouchers act on a full refund only; an offer order on partial ones
        // too, by the charge's total refunded so far.
        if (!pi) break;
        if (obj.refunded === true && refundVoucherOrder(tenantId, pi)) break;
        refundOrder(tenantId, pi, stripeRefundedCents(obj));
        break;
      }
      case "account.updated":
        updateStripeAccountStatus(tenantId, obj as unknown as StripeAccount);
        break;
      case "account.application.deauthorized":
        removeStripeConnection(tenantId);
        break;
    }
  } catch (err) {
    // A 500 makes Stripe retry, which is what we want for a write that failed.
    console.error(`[stripe webhook] ${event.type} failed`, err);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
