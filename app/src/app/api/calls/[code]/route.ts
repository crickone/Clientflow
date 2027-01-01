import { NextResponse, type NextRequest } from "next/server";

import { guard } from "@/lib/api/guard";
import { getCurrentMembership } from "@/lib/auth";
import { removeCallFromDiary, syncCallToDiary } from "@/lib/calls/calendarSync";
import { sendCallInviteEmails } from "@/lib/calls/inviteEmail";
import {
  deleteCallForTenant,
  getCallForTenant,
  updateCallForTenant,
} from "@/lib/calls/store";
import type { VideoCallStatus } from "@/lib/calls/model";

export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ code: string }> },
) {
  const denied = await guard("user");
  if (denied) return denied;
  const m = getCurrentMembership();
  if (!m) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  const { code } = await ctx.params;
  const call = getCallForTenant(m.tenant.id, code);
  if (!call) return NextResponse.json({ ok: false, error: "Call not found." }, { status: 404 });
  return NextResponse.json({ ok: true, call }, { headers: { "Cache-Control": "no-store" } });
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ code: string }> },
) {
  const denied = await guard("user");
  if (denied) return denied;
  const m = getCurrentMembership();
  if (!m) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  const { code } = await ctx.params;
  const before = getCallForTenant(m.tenant.id, code);
  if (!before) return NextResponse.json({ ok: false, error: "Call not found." }, { status: 404 });

  let body: {
    title?: string;
    description?: string;
    status?: VideoCallStatus;
    recordEnabled?: boolean;
    scheduledFor?: number | null;
    durationMin?: number | null;
    invitedEmails?: string[];
    resendInvites?: boolean;
    startedAt?: number;
    endedAt?: number;
    durationSec?: number;
    addParticipant?: string;
    participants?: string[];
  } = {};
  try {
    body = (await req.json()) ?? {};
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }

  const status =
    body.status === "scheduled" ||
    body.status === "lobby" ||
    body.status === "live" ||
    body.status === "ended"
      ? body.status
      : undefined;

  let updated = updateCallForTenant(m.tenant.id, code, {
    title: typeof body.title === "string" ? body.title : undefined,
    description: typeof body.description === "string" ? body.description : undefined,
    status,
    recordEnabled: typeof body.recordEnabled === "boolean" ? body.recordEnabled : undefined,
    scheduledFor:
      body.scheduledFor === null || typeof body.scheduledFor === "number"
        ? body.scheduledFor
        : undefined,
    durationMin:
      body.durationMin === null || typeof body.durationMin === "number"
        ? body.durationMin
        : undefined,
    invitedEmails: Array.isArray(body.invitedEmails)
      ? body.invitedEmails.filter((x): x is string => typeof x === "string")
      : undefined,
    startedAt: typeof body.startedAt === "number" ? body.startedAt : undefined,
    endedAt: typeof body.endedAt === "number" ? body.endedAt : undefined,
    durationSec: typeof body.durationSec === "number" ? body.durationSec : undefined,
    addParticipant: typeof body.addParticipant === "string" ? body.addParticipant : undefined,
    participants: Array.isArray(body.participants)
      ? body.participants.filter((x): x is string => typeof x === "string")
      : undefined,
  });

  if (!updated) return NextResponse.json({ ok: false, error: "Call not found." }, { status: 404 });

  const proto = req.headers.get("x-forwarded-proto") || "https";
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || "app.adonisagent.ie";
  const joinUrl = `${proto}://${host}/meet/${updated.code}`;

  if (
    updated.scheduledFor &&
    (body.scheduledFor !== undefined ||
      body.durationMin !== undefined ||
      body.title !== undefined ||
      body.description !== undefined ||
      body.invitedEmails !== undefined)
  ) {
    syncCallToDiary({ call: updated, joinUrl, userId: m.user.id });
    updated = getCallForTenant(m.tenant.id, updated.code) ?? updated;
  }

  let invitesSent = 0;
  if (body.resendInvites && updated.invitedEmails.length > 0) {
    const timeChanged =
      body.scheduledFor !== undefined && body.scheduledFor !== before.scheduledFor;
    const res = await sendCallInviteEmails({
      tenantId: m.tenant.id,
      call: updated,
      emails: updated.invitedEmails,
      senderName: (m.user.name || m.user.email).trim(),
      senderEmail: m.user.email,
      joinUrl,
      kind: timeChanged ? "rescheduled" : "invite",
    });
    invitesSent = res.sent;
  }

  return NextResponse.json({ ok: true, call: updated, invitesSent });
}

export async function DELETE(
  _req: NextRequest,
  ctx: { params: Promise<{ code: string }> },
) {
  const denied = await guard("user");
  if (denied) return denied;
  const m = getCurrentMembership();
  if (!m) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  const { code } = await ctx.params;
  const existing = getCallForTenant(m.tenant.id, code);
  const ok = deleteCallForTenant(m.tenant.id, code);
  if (!ok) return NextResponse.json({ ok: false, error: "Call not found." }, { status: 404 });
  if (existing?.calendarEventId) {
    removeCallFromDiary(existing.calendarEventId);
  }
  return NextResponse.json({ ok: true });
}
