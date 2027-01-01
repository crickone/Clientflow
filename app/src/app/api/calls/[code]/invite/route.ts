import { NextResponse, type NextRequest } from "next/server";

import { guard } from "@/lib/api/guard";
import { getCurrentMembership } from "@/lib/auth";
import { sendCallInviteEmails } from "@/lib/calls/inviteEmail";
import { getCallForTenant, updateCallForTenant } from "@/lib/calls/store";

export const dynamic = "force-dynamic";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ code: string }> },
) {
  const denied = await guard("user");
  if (denied) return denied;
  const m = getCurrentMembership();
  if (!m) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  const { code } = await ctx.params;
  const call = getCallForTenant(m.tenant.id, code);
  if (!call) return NextResponse.json({ ok: false, error: "Call not found." }, { status: 404 });

  let body: { emails?: string[]; note?: string } = {};
  try {
    body = (await req.json()) ?? {};
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid request body." }, { status: 400 });
  }

  const emails = Array.from(
    new Set(
      (Array.isArray(body.emails) ? body.emails : [])
        .map((e) => String(e || "").trim().toLowerCase())
        .filter((e) => EMAIL_RE.test(e)),
    ),
  ).slice(0, 12);

  if (emails.length === 0) {
    return NextResponse.json({ ok: false, error: "Enter at least one valid email address." }, { status: 400 });
  }

  const updated = updateCallForTenant(m.tenant.id, code, { addInvitedEmails: emails }) ?? call;

  const proto = req.headers.get("x-forwarded-proto") || "https";
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || "app.adonisagent.ie";
  const joinUrl = `${proto}://${host}/meet/${updated.code}`;
  const sender = (m.user.name || m.user.email).trim();
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 300) : "";

  const res = await sendCallInviteEmails({
    tenantId: m.tenant.id,
    call: updated,
    emails,
    senderName: sender,
    senderEmail: m.user.email,
    joinUrl,
    note: note || undefined,
    kind: "invite",
  });

  if (res.sent === 0) {
    return NextResponse.json(
      { ok: false, error: res.lastError || "Could not send invite email. You can still copy and share the call link." },
      { status: 502 },
    );
  }

  return NextResponse.json({ ok: true, sent: res.sent, joinUrl });
}
