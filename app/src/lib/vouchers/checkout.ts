import "server-only";

import { runWithTenant } from "@/lib/db/tenant";
import { createCheckoutSession } from "@/lib/stripe/api";
import { canTakePayments, getStripeConnection } from "@/lib/stripe/connection";
import { computeApplicationFeeCents, withApplicationFee } from "@/lib/stripe/platformFee";
import { getConnectFeeBps } from "@/lib/billing/settings";
import { formatRegionalMoney, regionalDateIso } from "@/lib/locale/region";
import { getTenantRegionFor } from "@/lib/locale/regionStore";
import { queueFunnelEvent, rememberVoucherCheckoutContext } from "@/lib/facebook/capi";
import type { AdContext } from "@/lib/facebook/capiModel";
import type { Arrival } from "@/lib/arrival";
import {
  colourwaysForStore,
  dublinDate,
  expiryDate,
  findColourway,
  formatEuro,
  formatLongDate,
  validateOrder,
  type OrderDraft,
  type OrderDraftField,
} from "./model";
import {
  brandPaletteForTenant,
  createPendingVoucherOrder,
  getStoreSettings,
  setVoucherOrderSession,
  setVoucherOrderStatus,
  storeFlagOn,
  storeTreatments,
} from "./store";
import type { VoucherStoreClaim } from "./storeToken";

export type CheckoutStart = { ok: true; url: string } | { ok: false; error: string; field?: OrderDraftField };

/**
 * Open Stripe Checkout for one voucher on the business's own connected
 * account. A pending order is written first; the webhook or the buyer's
 * return turns it into a voucher (fulfil.ts). No application fee: the
 * business keeps everything except Stripe's own fee.
 */
export async function startVoucherCheckout(
  claim: VoucherStoreClaim,
  draft: OrderDraft,
  now = Date.now(),
  adContext: AdContext | null = null,
  checkoutEventId: string | null = null,
  arrival: Arrival | null = null,
): Promise<CheckoutStart> {
  const conn = getStripeConnection(claim.tenantId);
  if (!conn || !canTakePayments(conn)) return { ok: false, error: "This business isn't taking payments online yet." };
  if (!storeFlagOn(claim.tenantId)) return { ok: false, error: "Gift vouchers aren't on sale online yet." };

  return runWithTenant(claim.tenantId, async (): Promise<CheckoutStart> => {
    const settings = getStoreSettings();
    if (!settings.enabled) return { ok: false, error: "Gift vouchers aren't on sale online yet." };
    const region = getTenantRegionFor(claim.tenantId);
    const palette = colourwaysForStore(brandPaletteForTenant(claim.tenantId), settings.theme);
    const today = regionalDateIso(now, region);
    const check = validateOrder(draft, {
      settings,
      treatments: storeTreatments(settings.therapyIds),
      colourwayIds: palette.map((c) => c.id),
      today,
    });
    if (!check.ok) return { ok: false, error: check.error, field: check.field };
    const o = check.order;

    const order = createPendingVoucherOrder(o, {
      colourway: findColourway(palette, o.colourwayId)!,
      stripeAccountId: conn.accountId,
      siteId: claim.siteId,
      siteUrl: claim.siteUrl,
      arrival,
    });
    const what = o.kind === "treatment" ? `${o.therapyName}` : formatRegionalMoney(o.valueCents, region);
    // Keep the buyer's consented ad context for server-side Purchase on Stripe
    // confirmation, and send InitiateCheckout deduplicated with the browser Pixel.
    if (adContext) {
      rememberVoucherCheckoutContext(claim.tenantId, order.id, adContext);
      const nameParts = o.buyerName.trim().split(/\s+/);
      queueFunnelEvent({
        tenantId: claim.tenantId,
        siteId: claim.siteId,
        name: "InitiateCheckout",
        eventId: checkoutEventId ?? `voucher-checkout-${order.id}`,
        ctx: adContext,
        custom: {
          value: o.valueCents / 100,
          currency: region.currency,
          content_name: `Gift voucher: ${what}`,
          content_ids: ["gift-voucher"],
          content_type: "product",
          num_items: 1,
        },
        person: {
          email: o.buyerEmail,
          phone: o.buyerPhone,
          firstName: nameParts[0] || null,
          lastName: nameParts.length > 1 ? nameParts.slice(1).join(" ") : null,
        },
      });
    }
    const meta = { kind: "voucher", tenant_id: String(claim.tenantId), voucher_order_id: String(order.id) };
    const feeCents = computeApplicationFeeCents(o.valueCents, getConnectFeeBps(claim.tenantId));
    const r = await createCheckoutSession(
      conn.accountId,
      {
        mode: "payment",
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: region.currency.toLowerCase(),
              unit_amount: o.valueCents,
              product_data: {
                name: `Gift voucher: ${what}`,
                description: `For ${o.toName}, from ${o.fromName}. Valid until ${formatLongDate(expiryDate(today, settings.expiryYears))}.`,
              },
            },
          },
        ],
        customer_email: o.buyerEmail,
        success_url: `${claim.siteUrl}/vouchers?paid=${order.id}&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${claim.siteUrl}/vouchers`,
        client_reference_id: String(order.id),
        metadata: meta,
        payment_intent_data: withApplicationFee({ metadata: meta, description: `Gift voucher ${what}` }, feeCents),
        expires_at: Math.floor(now / 1000) + 31 * 60,
        locale: "auto",
      },
      `voucher-order-${claim.tenantId}-${order.id}`,
    );
    if (!r.ok || !r.data.url) {
      setVoucherOrderStatus(order.id, "failed", ["pending"]);
      console.error("[vouchers] checkout failed", r.ok ? "no url" : r.error);
      return { ok: false, error: "Payments aren't working right now. Nothing was charged. Please try again shortly." };
    }
    setVoucherOrderSession(order.id, r.data.id);
    return { ok: true, url: r.data.url };
  });
}
