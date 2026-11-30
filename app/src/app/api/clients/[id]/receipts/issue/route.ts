import { NextResponse } from "next/server";

import { guard } from "@/lib/api/guard";
import { getCurrentTenantDb } from "@/lib/db/tenant";
import { issueClientReceipt } from "@/lib/receipts/store";

export const dynamic = "force-dynamic";

/**
 * Staff: issue the receipt for one row of this client's payment history that
 * should have one and has none ("No receipt issued"). Body: { key: "payment:12" }.
 * Tenant-scoped: the row must be in this business's own history for the client.
 */
export async function POST(req: Request, props: { params: Promise<{ id: string }> }) {
  const denied = await guard("user");
  if (denied) return denied;
  const clientId = Number((await props.params).id);
  if (!Number.isInteger(clientId) || clientId <= 0) return NextResponse.json({ ok: false, error: "Bad client id." }, { status: 400 });
  const body = (await req.json().catch(() => null)) as { key?: unknown } | null;
  const key = typeof body?.key === "string" ? body.key : "";
  const res = issueClientReceipt(getCurrentTenantDb(), clientId, key);
  if (!res.ok) return NextResponse.json(res, { status: 422 });
  return NextResponse.json(res);
}
