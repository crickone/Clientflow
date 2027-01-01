import { NextResponse, type NextRequest } from "next/server";

import { buildCallIcs } from "@/lib/calls/ics";
import { getPublicCallInfo } from "@/lib/calls/store";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ code: string }> },
) {
  const { code } = await ctx.params;
  const call = getPublicCallInfo(code);
  if (!call || !call.scheduledFor) {
    return NextResponse.json({ ok: false, error: "Scheduled call not found." }, { status: 404 });
  }

  const proto = req.headers.get("x-forwarded-proto") || "https";
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || "app.adonisagent.ie";
  const joinUrl = `${proto}://${host}/meet/${call.code}`;

  const ics = buildCallIcs({
    code: call.code,
    title: call.title,
    description: call.description,
    businessName: call.businessName,
    hostName: call.hostName,
    joinUrl,
    scheduledFor: call.scheduledFor,
    durationMin: call.durationMin,
  });

  const safeSlug =
    call.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 48) || call.code;

  return new NextResponse(ics, {
    status: 200,
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="${safeSlug}.ics"`,
      "Cache-Control": "no-store",
    },
  });
}
