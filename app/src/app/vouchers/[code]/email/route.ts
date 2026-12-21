import { NextRequest, NextResponse } from "next/server";

import { guard } from "@/lib/api/guard";
import { getCurrentTenant } from "@/lib/db/tenant";
import { renderCustomerVoucherEmail, renderGiftEmail, voucherBrand } from "@/lib/vouchers/email";
import { colourways, parseColourway, voucherTitle } from "@/lib/vouchers/model";
import {
  brandPaletteForTenant,
  getVoucherByCode,
  orderForVoucher,
  resolveTenantSiteForVoucher,
  therapyName,
} from "@/lib/vouchers/store";

export const dynamic = "force-dynamic";

/**
 * Staff preview of a voucher email (supports `?mode=gift` or `?mode=copy`),
 * rendered with this business's name, logo, colours, and live reveal link.
 */
export async function GET(request: NextRequest, props: { params: Promise<{ code: string }> }) {
  const denied = await guard("user");
  if (denied) return denied;
  const params = await props.params;
  let code: string;
  try {
    code = decodeURIComponent(params.code);
  } catch {
    return new NextResponse("Voucher not found", { status: 404 });
  }
  const v = getVoucherByCode(code);
  if (!v) return new NextResponse("Voucher not found", { status: 404 });

  const tenantId = getCurrentTenant().id;
  const order = orderForVoucher(v);
  const site = order ? { siteId: order.siteId, siteUrl: order.siteUrl } : resolveTenantSiteForVoucher(tenantId);
  const brand = voucherBrand(tenantId, site.siteId, site.siteUrl);
  const colourway = parseColourway(v.colourway) ?? colourways(brandPaletteForTenant(tenantId))[0]!;
  const title = voucherTitle({ kind: v.kind, valueEur: v.valueEur, therapyName: therapyName(v.therapyId) });
  const revealUrl = site.siteUrl && v.viewToken ? `${site.siteUrl}/v/${v.viewToken}` : null;
  const mode = request.nextUrl.searchParams.get("mode");

  const { html } =
    mode === "copy"
      ? renderCustomerVoucherEmail({
          brand,
          colourway,
          customerName: v.purchaserName,
          forName: v.recipientName || v.purchaserName,
          message: v.message,
          title,
          code: v.code,
          expiry: v.expiryDate,
          revealUrl,
        })
      : renderGiftEmail({
          brand,
          colourway,
          fromName: order?.fromName || v.purchaserName,
          toName: v.recipientName || "you",
          message: v.message,
          title,
          code: v.code,
          expiry: v.expiryDate,
          revealUrl,
        });

  return new NextResponse(html, { headers: { "content-type": "text/html; charset=utf-8" } });
}
