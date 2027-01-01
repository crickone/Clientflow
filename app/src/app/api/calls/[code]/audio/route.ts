import fs from "node:fs";
import path from "node:path";
import { NextResponse, type NextRequest } from "next/server";

import { guard } from "@/lib/api/guard";
import { getCurrentMembership } from "@/lib/auth";
import { getCallAudioFilePath } from "@/lib/calls/store";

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
  const fullPath = getCallAudioFilePath(m.tenant.id, code);
  if (!fullPath) {
    return NextResponse.json({ ok: false, error: "Recording not found." }, { status: 404 });
  }

  const ext = path.extname(fullPath).toLowerCase();
  const contentType =
    ext === ".m4a" ? "audio/mp4" : ext === ".ogg" ? "audio/ogg" : "audio/webm";
  const bytes = fs.readFileSync(fullPath);

  return new NextResponse(bytes, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(bytes.byteLength),
      "Cache-Control": "private, max-age=3600",
    },
  });
}
