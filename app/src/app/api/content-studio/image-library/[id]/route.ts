import { guard } from "@/lib/api/guard";
import { NextResponse } from "next/server";
import {
  deleteLibraryAsset,
  getLibraryAsset,
  LibraryFolderError,
  updateLibraryAsset,
} from "@/lib/image/library";

export const dynamic = "force-dynamic";

/** Fetch one asset row — used by the designer's poller to hydrate newly-generated backgrounds into its local library state. */
export async function GET(_req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const __auth = await guard("user");
  if (__auth) return __auth;
  const asset = getLibraryAsset(Number(params.id));
  if (!asset) {
    return NextResponse.json({ ok: false, error: "Not found." }, { status: 404 });
  }
  return NextResponse.json({ ok: true, asset });
}

export async function PATCH(req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const __auth = await guard("user");
  if (__auth) return __auth;
  const id = Number(params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ ok: false, error: "Invalid asset id." }, { status: 400 });
  }
  let body: { label?: string | null; folderId?: number | null };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }
  const patch: { label?: string | null; folderId?: number | null } = {};
  if ("label" in body) {
    patch.label = body.label == null ? null : String(body.label);
  }
  if ("folderId" in body) {
    if (body.folderId === null || body.folderId === undefined) {
      patch.folderId = null;
    } else {
      const fid = Number(body.folderId);
      if (!Number.isInteger(fid) || fid <= 0) {
        return NextResponse.json({ ok: false, error: "Invalid folder id." }, { status: 400 });
      }
      patch.folderId = fid;
    }
  }
  try {
    const updated = updateLibraryAsset(id, patch);
    if (!updated) {
      return NextResponse.json({ ok: false, error: "Not found." }, { status: 404 });
    }
    return NextResponse.json({ ok: true, asset: updated });
  } catch (err) {
    if (err instanceof LibraryFolderError) {
      return NextResponse.json({ ok: false, error: err.message }, { status: err.status });
    }
    throw err;
  }
}

export async function DELETE(_req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const __auth = await guard("user");
  if (__auth) return __auth;
  const id = Number(params.id);
  const asset = getLibraryAsset(id);
  if (!asset) {
    return NextResponse.json(
      { ok: false, error: "Not found." },
      { status: 404 },
    );
  }
  deleteLibraryAsset(id);
  return NextResponse.json({ ok: true });
}
