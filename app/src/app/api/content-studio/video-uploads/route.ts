import { NextResponse } from "next/server";

import { guard } from "@/lib/api/guard";
import { getCurrentTenant } from "@/lib/db/tenant";
import { startVideoUpload, VideoUploadError } from "@/lib/image/videoUpload";

export const dynamic = "force-dynamic";

/**
 * Start sending a video to the library in pieces (lib/image/videoUpload.ts):
 * { name, type, size } in, { uploadId, chunkBytes } out. The pieces go to
 * PUT /api/content-studio/video-uploads/<id>?offset=N, and a POST there
 * finishes it.
 */
export async function POST(req: Request) {
  const denied = await guard("user");
  if (denied) return denied;
  const body = (await req.json().catch(() => ({}))) as { name?: unknown; type?: unknown; size?: unknown };
  try {
    const r = startVideoUpload(getCurrentTenant().id, { name: body.name, type: body.type, size: body.size });
    return NextResponse.json({ ok: true, ...r });
  } catch (e) {
    if (e instanceof VideoUploadError) return NextResponse.json({ ok: false, error: e.message }, { status: e.status });
    throw e;
  }
}
