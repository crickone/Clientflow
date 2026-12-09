import { guard } from "@/lib/api/guard";
import { NextResponse } from "next/server";
import { LibraryFolderError, moveLibraryAssets } from "@/lib/image/library";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const __auth = await guard("user");
  if (__auth) return __auth;
  let body: { assetIds?: unknown; folderId?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }
  const ids = Array.isArray(body.assetIds)
    ? body.assetIds.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0)
    : [];
  if (ids.length === 0) {
    return NextResponse.json({ ok: false, error: "No assets selected." }, { status: 400 });
  }
  let folderId: number | null = null;
  if (body.folderId !== null && body.folderId !== undefined && body.folderId !== "") {
    const fid = Number(body.folderId);
    if (!Number.isInteger(fid) || fid <= 0) {
      return NextResponse.json({ ok: false, error: "Invalid folder id." }, { status: 400 });
    }
    folderId = fid;
  }
  try {
    const moved = moveLibraryAssets(ids, folderId);
    return NextResponse.json({ ok: true, moved, folderId });
  } catch (err) {
    if (err instanceof LibraryFolderError) {
      return NextResponse.json({ ok: false, error: err.message }, { status: err.status });
    }
    throw err;
  }
}
