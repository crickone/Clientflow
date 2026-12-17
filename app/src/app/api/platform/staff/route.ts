import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { guardPlatform } from "@/lib/platform/auth";
import { invitePlatformStaff, listPlatformStaff, revokePlatformStaff, setPlatformRole } from "@/lib/platform/roles";
import { getNotifyPrefs, setNotifyPrefs } from "@/lib/platform/notify";
import { recordAudit, requestIp } from "@/lib/platform/audit";
import { parseId } from "@/lib/platform/routeTenant";
import { sendPlatformEmail } from "@/lib/billing/emails";

export const dynamic = "force-dynamic";

/** Who has console access, and what each of them may do. Readable by both roles. */
export async function GET(req: NextRequest) {
  const g = guardPlatform(req);
  if (g instanceof Response) return g;
  return NextResponse.json({ staff: listPlatformStaff(), you: { userId: g.userId, role: g.role, notify: getNotifyPrefs(g.userId) } });
}

const patchSchema = z.object({
  userId: z.number().int().positive(),
  role: z.enum(["owner", "manager"]),
});

/**
 * Change a staff member's role. Owner-only, and audited whichever way it
 * goes: who may do what is exactly the kind of change an audit log exists
 * for. `setPlatformRole` itself refuses a self-demotion and the removal of
 * the last owner.
 */
export async function PATCH(req: NextRequest) {
  const g = guardPlatform(req);
  if (g instanceof Response) return g;
  const ip = requestIp(req);
  const action = "set-staff-role";

  if (g.role !== "owner") {
    recordAudit({ actorUserId: g.userId, actorEmail: g.email, actorRole: g.role, tenantId: null, action, ip, ok: false, error: "not an owner" });
    return NextResponse.json({ ok: false, error: "Only an owner can change console access." }, { status: 403 });
  }

  let parsed;
  try {
    parsed = patchSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ ok: false, error: "Pick a staff member and a role." }, { status: 400 });
  }

  const result = setPlatformRole(parsed.userId, parsed.role, g.userId);
  recordAudit({
    actorUserId: g.userId,
    actorEmail: g.email,
    actorRole: g.role,
    tenantId: null,
    action,
    detail: { userId: parsed.userId, role: parsed.role },
    ip,
    ok: result.ok,
    error: result.ok ? null : result.error,
  });
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: 400 });
  return NextResponse.json({ ok: true, staff: listPlatformStaff() });
}

const prefsSchema = z.object({ notify: z.object({ instant: z.boolean(), digest: z.boolean() }) });

/** A staff member's own notification preferences. Not audited: it is their own inbox. */
export async function PUT(req: NextRequest) {
  const g = guardPlatform(req);
  if (g instanceof Response) return g;
  const parsed = prefsSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "That request does not make sense." }, { status: 400 });
  setNotifyPrefs(g.userId, parsed.data.notify);
  return NextResponse.json({ ok: true, notify: getNotifyPrefs(g.userId) });
}

const inviteSchema = z.object({
  email: z.string().trim().email().max(200),
  role: z.enum(["owner", "manager"]),
  name: z.string().trim().max(120).optional(),
});

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Add or invite a platform staff member. Owner-only and audited. */
export async function POST(req: NextRequest) {
  const g = guardPlatform(req);
  if (g instanceof Response) return g;
  const ip = requestIp(req);
  const action = "staff.invite";

  if (g.role !== "owner") {
    recordAudit({ actorUserId: g.userId, actorEmail: g.email, actorRole: g.role, tenantId: null, action, ip, ok: false, error: "not an owner" });
    return NextResponse.json({ ok: false, error: "Only an owner can grant console access." }, { status: 403 });
  }

  const parsed = inviteSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: parsed.error.issues[0]?.message ?? "Enter a valid email and role." }, { status: 400 });
  }

  const result = invitePlatformStaff({ email: parsed.data.email, role: parsed.data.role, name: parsed.data.name ?? null });
  recordAudit({
    actorUserId: g.userId,
    actorEmail: g.email,
    actorRole: g.role,
    tenantId: null,
    action,
    detail: { email: parsed.data.email.toLowerCase(), role: parsed.data.role, existing: result.ok ? result.existing : undefined },
    ip,
    ok: result.ok,
    error: result.ok ? null : result.error,
  });
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: 400 });

  if (result.tempPassword) {
    const consoleUrl = (process.env.ADMIN_CONSOLE_URL ?? "https://admin.adonisagent.ie").replace(/\/+$/, "");
    try {
      await sendPlatformEmail(
        result.email,
        "Your AdonisAgent Console access is ready",
        `<p>You have been granted <strong>${esc(parsed.data.role)}</strong> access to the AdonisAgent Platform Console.</p>
         <p>Sign in at <a href="${esc(consoleUrl)}/login">${esc(consoleUrl)}/login</a> using:</p>
         <p><strong>Email:</strong> ${esc(result.email)}<br/>
            <strong>Temporary password:</strong> ${esc(result.tempPassword)}</p>`,
      );
    } catch (err) {
      console.error("[platform-staff] welcome email failed:", err);
    }
  }

  return NextResponse.json({
    ok: true,
    staff: listPlatformStaff(),
    existing: result.existing,
    ...(result.tempPassword ? { tempPassword: result.tempPassword } : {}),
  });
}

/** Revoke a platform staff member's console access. Owner-only and audited. */
export async function DELETE(req: NextRequest) {
  const g = guardPlatform(req);
  if (g instanceof Response) return g;
  const ip = requestIp(req);
  const action = "staff.revoke";

  if (g.role !== "owner") {
    recordAudit({ actorUserId: g.userId, actorEmail: g.email, actorRole: g.role, tenantId: null, action, ip, ok: false, error: "not an owner" });
    return NextResponse.json({ ok: false, error: "Only an owner can revoke console access." }, { status: 403 });
  }

  const userId = parseId(req.nextUrl.searchParams.get("userId"));
  if (!userId) return NextResponse.json({ ok: false, error: "Pick a staff member to revoke." }, { status: 400 });

  const result = revokePlatformStaff(userId, g.userId);
  recordAudit({
    actorUserId: g.userId,
    actorEmail: g.email,
    actorRole: g.role,
    tenantId: null,
    action,
    detail: { userId },
    ip,
    ok: result.ok,
    error: result.ok ? null : result.error,
  });
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: 400 });
  return NextResponse.json({ ok: true, staff: listPlatformStaff() });
}
