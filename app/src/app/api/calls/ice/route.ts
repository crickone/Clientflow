import { NextResponse } from "next/server";
import { buildIceServers } from "@/lib/calls/model";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(
    { ok: true, iceServers: buildIceServers(process.env) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
