/**
 * What a Stripe refund does to an online order (pure). Stripe reports the
 * total refunded on the charge so far, so a repeat webhook carries the same
 * figure and changes nothing.
 *
 *  - full: everything is back with the buyer. The order is refunded and its
 *    payment row goes.
 *  - partial: the order stays paid, its payment is lowered to what was kept.
 *  - none: nothing new since the last refund we saw.
 */
export type RefundPlan = {
  kind: "full" | "partial" | "none";
  /** What the order's payment row should be worth after this refund. */
  paymentAmountCents: number;
  /** offer_orders.refunded_cents after this refund. */
  refundedCents: number;
};

export function refundPlan(orderAmountCents: number, alreadyRefundedCents: number, stripeAmountRefundedCents: number): RefundPlan {
  const amount = Math.max(0, Math.round(orderAmountCents));
  const already = Math.min(amount, Math.max(0, Math.round(alreadyRefundedCents || 0)));
  const reported = Number.isFinite(stripeAmountRefundedCents) ? Math.min(amount, Math.max(0, Math.round(stripeAmountRefundedCents))) : 0;
  if (reported <= already) return { kind: "none", paymentAmountCents: amount - already, refundedCents: already };
  if (reported >= amount) return { kind: "full", paymentAmountCents: 0, refundedCents: amount };
  return { kind: "partial", paymentAmountCents: amount - reported, refundedCents: reported };
}

/**
 * The refunded figure from a Stripe charge object: `amount_refunded` in
 * cents, or the whole order when the charge says it is fully refunded.
 */
export function stripeRefundedCents(charge: { amount_refunded?: unknown; refunded?: unknown }): number {
  if (charge.refunded === true) return Number.MAX_SAFE_INTEGER;
  return typeof charge.amount_refunded === "number" && Number.isFinite(charge.amount_refunded) ? charge.amount_refunded : 0;
}
