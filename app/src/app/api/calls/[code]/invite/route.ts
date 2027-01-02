import { NextResponse, type NextRequest } from "next/server";

import { guard } from "@/lib/api/guard";
import { getCurrentMembership } from "@/lib/auth";
import { inviteToCall } from "@/lib/calls";

export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ code: string }> },
) {
  const denied = await guard("user");
  if (denied) return denied;
  const m = getCurrentMembership();
  if (!m) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  const { code } = await ctx.params;

  let body: { emails?: string[]; note?: string } = {};
  try {
    body = (await req.json()) ?? {};
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid request body." }, { status: 400 });
  }

  const res = await inviteToCall({
    tenantId: m.tenant.id,
    code,
    userId: m.user.id,
    senderName: (m.user.name || m.user.email).trim(),
    senderEmail: m.user.email,
    emails: Array.isArray(body.emails) ? body.emails.map((e) => String(e || "")) : [],
    note: typeof body.note === "string" ? body.note : undefined,
    joinBase: { headers: req.headers },
  });

  if (!res.ok) {
    return NextResponse.json({ ok: false, error: res.error }, { status: res.status });
  }

  return NextResponse.json({ ok: true, sent: res.sent, joinUrl: res.joinUrl });
}
