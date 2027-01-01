import { NextResponse, type NextRequest } from "next/server";

import { guard } from "@/lib/api/guard";
import { getCurrentMembership } from "@/lib/auth";
import { getCallForTenant } from "@/lib/calls/store";
import { sendEmailForTenant } from "@/lib/email";

export const dynamic = "force-dynamic";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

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

  const proto = req.headers.get("x-forwarded-proto") || "https";
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || "app.adonisagent.ie";
  const joinUrl = `${proto}://${host}/meet/${call.code}`;
  const sender = (m.user.name || m.user.email).trim();
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 300) : "";

  const subject = `${sender} invited you to a call: ${call.title}`;
  const text = [
    `${sender} (${call.businessName}) invited you to join "${call.title}".`,
    note ? `\n${note}\n` : "",
    `Join the call: ${joinUrl}`,
  ]
    .filter(Boolean)
    .join("\n");

  const html = `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#111827;">
      <p style="font-size:13px;color:#6b7280;margin:0 0 8px;">${escapeHtml(call.businessName)} · Adonis Calls</p>
      <h2 style="font-size:20px;margin:0 0 12px;color:#111827;">${escapeHtml(call.title)}</h2>
      <p style="font-size:15px;line-height:1.55;margin:0 0 16px;color:#374151;">
        ${escapeHtml(sender)} invited you to join a live video call. No account is required.
      </p>
      ${note ? `<p style="font-size:14px;line-height:1.5;margin:0 0 20px;padding:12px 14px;background:#f3f4f6;border-radius:8px;color:#1f2937;">${escapeHtml(note)}</p>` : ""}
      <a href="${escapeHtml(joinUrl)}" style="display:inline-block;background:#111827;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:11px 22px;border-radius:999px;">
        Join call
      </a>
      <p style="font-size:12px;color:#6b7280;margin:20px 0 0;">Or copy this link: <a href="${escapeHtml(joinUrl)}" style="color:#2563eb;">${escapeHtml(joinUrl)}</a></p>
    </div>
  `;

  let sent = 0;
  let lastError: string | null = null;
  for (const to of emails) {
    const res = await sendEmailForTenant(m.tenant.id, { to, subject, text, html });
    if (res.ok) sent++;
    else lastError = res.error ?? "Email send failed";
  }

  if (sent === 0) {
    return NextResponse.json(
      { ok: false, error: lastError || "Could not send invite email. You can still copy and share the call link." },
      { status: 502 },
    );
  }

  return NextResponse.json({ ok: true, sent, joinUrl });
}
