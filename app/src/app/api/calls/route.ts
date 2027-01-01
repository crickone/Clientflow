import { NextResponse, type NextRequest } from "next/server";

import { guard } from "@/lib/api/guard";
import { getCurrentMembership } from "@/lib/auth";
import { getBusinessProfile } from "@/lib/businessProfile";
import { syncCallToDiary } from "@/lib/calls/calendarSync";
import { sendCallInviteEmails } from "@/lib/calls/inviteEmail";
import { createCallRoom, getCallForTenant, listCallsForTenant } from "@/lib/calls/store";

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

  let businessName = m.tenant.name;
  try {
    businessName = getBusinessProfile().businessName || m.tenant.name;
  } catch {
    // fallback to tenant name
  }

  const scheduledFor =
    typeof body.scheduledFor === "number" && Number.isFinite(body.scheduledFor) && body.scheduledFor > 0
      ? Math.round(body.scheduledFor)
      : null;

  let call = createCallRoom({
    tenantId: m.tenant.id,
    businessName,
    title: typeof body.title === "string" ? body.title : scheduledFor ? "Scheduled Call" : "Quick Call",
    description: typeof body.description === "string" ? body.description : "",
    hostName: (m.user.name || m.user.email).trim(),
    hostEmail: m.user.email,
    recordEnabled: body.recordEnabled !== false,
    guestAllowed: body.guestAllowed !== false,
    scheduledFor,
    durationMin: typeof body.durationMin === "number" ? body.durationMin : scheduledFor ? 30 : null,
    invitedEmails: Array.isArray(body.invitedEmails)
      ? body.invitedEmails.filter((x): x is string => typeof x === "string")
      : [],
    linkedClientId: typeof body.linkedClientId === "number" ? body.linkedClientId : null,
    linkedLeadId: typeof body.linkedLeadId === "number" ? body.linkedLeadId : null,
  });

  const proto = req.headers.get("x-forwarded-proto") || "https";
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || "app.adonisagent.ie";
  const joinUrl = `${proto}://${host}/meet/${call.code}`;

  if (call.scheduledFor) {
    syncCallToDiary({ call, joinUrl, userId: m.user.id });
    call = getCallForTenant(m.tenant.id, call.code) ?? call;
  }

  let invitesSent = 0;
  let inviteError: string | null = null;
  if (body.sendInvites && call.invitedEmails.length > 0) {
    const res = await sendCallInviteEmails({
      tenantId: m.tenant.id,
      call,
      emails: call.invitedEmails,
      senderName: (m.user.name || m.user.email).trim(),
      senderEmail: m.user.email,
      joinUrl,
      kind: "invite",
    });
    invitesSent = res.sent;
    inviteError = res.sent === 0 ? res.lastError : null;
  }

  return NextResponse.json({ ok: true, call, joinUrl, invitesSent, inviteError });
}
