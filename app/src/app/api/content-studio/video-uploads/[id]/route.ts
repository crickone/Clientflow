import { NextResponse } from "next/server";

import { guard } from "@/lib/api/guard";
import { getCurrentTenant } from "@/lib/db/tenant";
import { appendVideoChunk, finishVideoUpload, VideoUploadError } from "@/lib/image/videoUpload";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

function refused(e: unknown) {
  if (e instanceof VideoUploadError) {
    return NextResponse.json({ ok: false, error: e.message, ...(e.received !== undefined ? { received: e.received } : {}) }, { status: e.status });
  }
  throw e;
}

/** One piece of the video, as the raw request body, at ?offset=N. Streamed to disk. */
export async function PUT(req: Request, props: { params: Promise<{ id: string }> }) {
  const denied = await guard("user");
  if (denied) return denied;
  const { id } = await props.params;
  const offset = Number(new URL(req.url).searchParams.get("offset"));
  try {
    const r = await appendVideoChunk(getCurrentTenant().id, id, offset, req.body);
    return NextResponse.json({ ok: true, ...r });
  } catch (e) {
    return refused(e);
  }
}

/** Every piece is in: the video joins the library. Returns the library row as the library upload does. */
export async function POST(req: Request, props: { params: Promise<{ id: string }> }) {
  const denied = await guard("user");
  if (denied) return denied;
  const { id } = await props.params;
  let folderId: number | null = null;
  try {
    const body = (await req.json().catch(() => ({}))) as { folderId?: unknown };
    if (body.folderId !== null && body.folderId !== undefined && body.folderId !== "") {
      const fid = Number(body.folderId);
      if (Number.isInteger(fid) && fid > 0) folderId = fid;
    }
  } catch {
    // empty body is valid
  }
  try {
    const asset = await finishVideoUpload(getCurrentTenant().id, id, folderId);
    return NextResponse.json({ ok: true, assets: [asset] });
  } catch (e) {
    return refused(e);
  }
}
