import { NextResponse } from "next/server";

import { getCurrentClient } from "@/lib/clientAuth";
import { getTenantDbById } from "@/lib/db/tenant";
import { downloadHeaders, receiptPdf } from "@/lib/receipts/files";
import { receiptBelongsTo } from "@/lib/receipts/store";

export const dynamic = "force-dynamic";

/** The signed-in member's own receipt as a PDF. Any other receipt id is not found. */
export async function GET(_req: Request, props: { params: Promise<{ id: string }> }) {
  const c = getCurrentClient();
  if (!c) return NextResponse.json({ ok: false, error: "Please sign in again." }, { status: 401 });
  const id = Number((await props.params).id);
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ ok: false, error: "Bad receipt id." }, { status: 400 });
  const h = getTenantDbById(c.tenantId);
  if (!receiptBelongsTo(h, c.clientId, id)) return NextResponse.json({ ok: false, error: "Receipt not found." }, { status: 404 });
  const file = await receiptPdf(h, c.tenantId, id);
  if (!file) return NextResponse.json({ ok: false, error: "Receipt not found." }, { status: 404 });
  return new NextResponse(Buffer.from(file.bytes), { headers: downloadHeaders(file.filename, "application/pdf") });
}
