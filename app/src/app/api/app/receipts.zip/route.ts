import { NextResponse, type NextRequest } from "next/server";

import { getCurrentClient } from "@/lib/clientAuth";
import { getTenantDbById } from "@/lib/db/tenant";
import { clientReceiptsZip, downloadHeaders } from "@/lib/receipts/files";
import { parseYear } from "@/lib/receipts/model";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** The signed-in member's own receipts as a zip of PDFs. `?year=2026` for one year. */
export async function GET(req: NextRequest) {
  const c = getCurrentClient();
  if (!c) return NextResponse.json({ ok: false, error: "Please sign in again." }, { status: 401 });
  const year = parseYear(req.nextUrl.searchParams.get("year"));
  const zip = await clientReceiptsZip(getTenantDbById(c.tenantId), c.tenantId, c.clientId, `${c.client.firstName} ${c.client.lastName}`, year, { member: true });
  return new NextResponse(Buffer.from(zip.bytes), { headers: downloadHeaders(zip.filename, "application/zip") });
}
