import { NextResponse, type NextRequest } from "next/server";

import { guard } from "@/lib/api/guard";
import { getCurrentMembership } from "@/lib/auth";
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
  let body: {
    title?: string;
    status?: VideoCallStatus;
    recordEnabled?: boolean;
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
    body.status === "lobby" || body.status === "live" || body.status === "ended"
      ? body.status
      : undefined;

  const updated = updateCallForTenant(m.tenant.id, code, {
    title: typeof body.title === "string" ? body.title : undefined,
    status,
    recordEnabled: typeof body.recordEnabled === "boolean" ? body.recordEnabled : undefined,
    startedAt: typeof body.startedAt === "number" ? body.startedAt : undefined,
    endedAt: typeof body.endedAt === "number" ? body.endedAt : undefined,
    durationSec: typeof body.durationSec === "number" ? body.durationSec : undefined,
    addParticipant: typeof body.addParticipant === "string" ? body.addParticipant : undefined,
    participants: Array.isArray(body.participants)
      ? body.participants.filter((x): x is string => typeof x === "string")
      : undefined,
  });

  if (!updated) return NextResponse.json({ ok: false, error: "Call not found." }, { status: 404 });
  return NextResponse.json({ ok: true, call: updated });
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
  const ok = deleteCallForTenant(m.tenant.id, code);
  if (!ok) return NextResponse.json({ ok: false, error: "Call not found." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
