import { NextResponse } from "next/server";

import { guard } from "@/lib/api/guard";
import { getCurrentMembership } from "@/lib/auth";
import { getCurrentTenant, getCurrentTenantDb } from "@/lib/db/tenant";
import { emailReceipt } from "@/lib/receipts/email";
import { getReceipt } from "@/lib/receipts/store";

export const dynamic = "force-dynamic";

/** Staff: email this receipt as a PDF to the client's email on file. */
export async function POST(_req: Request, props: { params: Promise<{ id: string }> }) {
  const denied = await guard("user");
  if (denied) return denied;
  const id = Number((await props.params).id);
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ ok: false, error: "Bad receipt id." }, { status: 400 });
  if (!getReceipt(getCurrentTenantDb(), id)) return NextResponse.json({ ok: false, error: "Receipt not found." }, { status: 404 });
  const res = await emailReceipt(getCurrentTenant().id, id, { userId: getCurrentMembership()?.user.id ?? null });
  if (!res.ok) return NextResponse.json({ ok: false, error: res.error }, { status: 422 });
  return NextResponse.json({ ok: true, to: res.to ?? null });
}
