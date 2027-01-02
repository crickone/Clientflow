import { NextResponse, type NextRequest } from "next/server";

import { guard } from "@/lib/api/guard";
import { getCurrentMembership } from "@/lib/auth";
import { createCall, listCallsForTenant } from "@/lib/calls";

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
    description?: string;
    recordEnabled?: boolean;
    guestAllowed?: boolean;
    scheduledFor?: number | null;
    durationMin?: number | null;
    invitedEmails?: string[];
    sendInvites?: boolean;
    linkedClientId?: number | null;
    linkedLeadId?: number | null;
  } = {};
  try {
    body = (await req.json()) ?? {};
  } catch {
    body = {};
  }

  const res = await createCall({
    tenantId: m.tenant.id,
    tenantName: m.tenant.name,
    userId: m.user.id,
    hostName: (m.user.name || m.user.email).trim(),
    hostEmail: m.user.email,
    title: typeof body.title === "string" ? body.title : undefined,
    description: typeof body.description === "string" ? body.description : undefined,
    recordEnabled: body.recordEnabled !== false,
    guestAllowed: body.guestAllowed !== false,
    scheduledFor: typeof body.scheduledFor === "number" ? body.scheduledFor : null,
    durationMin: typeof body.durationMin === "number" ? body.durationMin : undefined,
    invitedEmails: Array.isArray(body.invitedEmails)
      ? body.invitedEmails.filter((x): x is string => typeof x === "string")
      : [],
    sendInvites: Boolean(body.sendInvites),
    linkedClientId: typeof body.linkedClientId === "number" ? body.linkedClientId : null,
    linkedLeadId: typeof body.linkedLeadId === "number" ? body.linkedLeadId : null,
    joinBase: { headers: req.headers },
  });

  return NextResponse.json({ ok: true, ...res });
}
