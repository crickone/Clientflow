import { NextResponse, type NextRequest } from "next/server";

import { guard } from "@/lib/api/guard";
import { getCurrentMembership } from "@/lib/auth";
import { getBusinessProfile } from "@/lib/businessProfile";
import { createCallRoom, listCallsForTenant } from "@/lib/calls/store";

export const dynamic = "force-dynamic";

export async function GET() {
  const denied = await guard("user");
  if (denied) return denied;
  const m = getCurrentMembership();
  if (!m) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  const calls = listCallsForTenant(m.tenant.id);
  return NextResponse.json({ ok: true, calls }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const denied = await guard("user");
  if (denied) return denied;
  const m = getCurrentMembership();
  if (!m) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  let body: {
    title?: string;
    recordEnabled?: boolean;
    guestAllowed?: boolean;
    linkedClientId?: number | null;
    linkedLeadId?: number | null;
  } = {};
  try {
    body = (await req.json()) ?? {};
  } catch {
    body = {};
  }

  let businessName = m.tenant.name;
  try {
    businessName = getBusinessProfile().businessName || m.tenant.name;
  } catch {
    // fallback to tenant name
  }

  const call = createCallRoom({
    tenantId: m.tenant.id,
    businessName,
    title: typeof body.title === "string" ? body.title : "Quick Call",
    hostName: (m.user.name || m.user.email).trim(),
    hostEmail: m.user.email,
    recordEnabled: body.recordEnabled !== false,
    guestAllowed: body.guestAllowed !== false,
    linkedClientId: typeof body.linkedClientId === "number" ? body.linkedClientId : null,
    linkedLeadId: typeof body.linkedLeadId === "number" ? body.linkedLeadId : null,
  });

  return NextResponse.json({ ok: true, call });
}
