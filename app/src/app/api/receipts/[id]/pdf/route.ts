import { NextResponse } from "next/server";

import { guard } from "@/lib/api/guard";
import { getCurrentTenant, getCurrentTenantDb } from "@/lib/db/tenant";
import { downloadHeaders, receiptPdf } from "@/lib/receipts/files";

export const dynamic = "force-dynamic";

/**
 * One receipt as a PDF, for staff of the business that issued it. The id is
 * looked up in the caller's own business DB only, so another business's
 * receipt id finds nothing here.
 */
export async function GET(_req: Request, props: { params: Promise<{ id: string }> }) {
  const denied = await guard("user");
  if (denied) return denied;
  const id = Number((await props.params).id);
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ ok: false, error: "Bad receipt id." }, { status: 400 });
  const file = await receiptPdf(getCurrentTenantDb(), getCurrentTenant().id, id);
  if (!file) return NextResponse.json({ ok: false, error: "Receipt not found." }, { status: 404 });
  return new NextResponse(Buffer.from(file.bytes), { headers: downloadHeaders(file.filename, "application/pdf") });
}
