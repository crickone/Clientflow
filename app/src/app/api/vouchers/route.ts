import { NextResponse } from "next/server";
import { guard } from "@/lib/api/guard";
import { vouchersForClient } from "@/lib/vouchers/redeem";

export const dynamic = "force-dynamic";

/**
 * GET /api/vouchers?clientId=<id>: the vouchers this client can pay with, by
 * their client record or their phone (lib/vouchers/redeem vouchersForClient).
 * Staff only, like the code lookup beside it.
 */
export async function GET(req: Request) {
  const denied = await guard("user");
  if (denied) return denied;
  const clientId = Number(new URL(req.url).searchParams.get("clientId"));
  if (!Number.isInteger(clientId) || clientId <= 0) return NextResponse.json({ vouchers: [] });
  const vouchers = vouchersForClient(clientId).map((v) => ({
    code: v.code,
    kind: v.kind,
    therapyName: v.therapyName,
    recipientName: v.recipientName,
    recipientPhone: v.recipientPhone,
    purchaserName: v.purchaserName,
    balanceEur: v.balanceEur,
    expiryDate: v.expiryDate,
    expired: v.expired,
    matchedBy: v.matchedBy,
  }));
  return NextResponse.json({ vouchers });
}
