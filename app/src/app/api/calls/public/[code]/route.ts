import { NextResponse, type NextRequest } from "next/server";

import { buildIceServers } from "@/lib/calls/model";
import { getPublicCallInfo, recordGuestParticipant } from "@/lib/calls/store";

export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ code: string }> },
) {
  const { code } = await ctx.params;
  const call = getPublicCallInfo(code);
  if (!call || !call.guestAllowed) {
    return NextResponse.json({ ok: false, error: "Call not found." }, { status: 404 });
  }

  return NextResponse.json(
    { ok: true, call, iceServers: buildIceServers(process.env) },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ code: string }> },
) {
  const { code } = await ctx.params;
  const call = getPublicCallInfo(code);
  if (!call || !call.guestAllowed) {
    return NextResponse.json({ ok: false, error: "Call not found." }, { status: 404 });
  }

  try {
    const body = (await req.json()) as { name?: string };
    if (typeof body?.name === "string" && body.name.trim()) {
      recordGuestParticipant(code, body.name.trim());
    }
  } catch {
    // ignore malformed body
  }

  return NextResponse.json({ ok: true });
}
