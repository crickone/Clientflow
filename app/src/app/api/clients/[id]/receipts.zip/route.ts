import { NextResponse, type NextRequest } from "next/server";
import { eq } from "drizzle-orm";

import { guard } from "@/lib/api/guard";
import { clients } from "@/lib/db/schema";
import { getCurrentTenant, getCurrentTenantDb } from "@/lib/db/tenant";
import { clientReceiptsZip, downloadHeaders } from "@/lib/receipts/files";
import { parseYear } from "@/lib/receipts/model";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Staff: every receipt of one client as a zip of PDFs. `?year=2026` for one year; none or `all` for every year. */
export async function GET(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const denied = await guard("user");
  if (denied) return denied;
  const id = Number((await props.params).id);
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ ok: false, error: "Bad client id." }, { status: 400 });
  const h = getCurrentTenantDb();
  const client = h.select({ firstName: clients.firstName, lastName: clients.lastName }).from(clients).where(eq(clients.id, id)).get();
  if (!client) return NextResponse.json({ ok: false, error: "Client not found." }, { status: 404 });
  const year = parseYear(req.nextUrl.searchParams.get("year"));
  const zip = await clientReceiptsZip(h, getCurrentTenant().id, id, `${client.firstName} ${client.lastName}`, year);
  return new NextResponse(Buffer.from(zip.bytes), { headers: downloadHeaders(zip.filename, "application/zip") });
}
