import { NextResponse } from "next/server";

import { guard } from "@/lib/api/guard";
import { getCurrentTenantDb } from "@/lib/db/tenant";
import { issueBusinessReceipt } from "@/lib/receipts/store";

export const dynamic = "force-dynamic";

/** Staff: issue a receipt for any eligible row in the business payment ledger. */
export async function POST(req: Request) {
  const denied = await guard("user");
  if (denied) return denied;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Bad request." }, { status: 400 });
  }
  const key = typeof (body as { key?: unknown })?.key === "string" ? (body as { key: string }).key : "";
  if (!key) return NextResponse.json({ ok: false, error: "Missing payment key." }, { status: 400 });
  const res = issueBusinessReceipt(getCurrentTenantDb(), key);
  if (!res.ok) return NextResponse.json({ ok: false, error: res.error }, { status: 422 });
  return NextResponse.json({ ok: true, id: res.id, number: res.number });
}
