import { guard } from "@/lib/api/guard";
import { NextResponse } from "next/server";
import {
  deleteLibraryFolder,
  LibraryFolderError,
  updateLibraryFolder,
} from "@/lib/image/library";

export const dynamic = "force-dynamic";

export async function PATCH(req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const __auth = await guard("user");
  if (__auth) return __auth;
  const id = Number(params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ ok: false, error: "Invalid folder id." }, { status: 400 });
  }
  let body: { name?: unknown; parentId?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }
  const patch: { name?: string; parentId?: number | null } = {};
  if ("name" in body) {
    patch.name = typeof body.name === "string" ? body.name : "";
  }
  if ("parentId" in body) {
    if (body.parentId === null || body.parentId === undefined || body.parentId === "") {
      patch.parentId = null;
    } else {
      const pid = Number(body.parentId);
      if (!Number.isInteger(pid) || pid <= 0) {
        return NextResponse.json({ ok: false, error: "Invalid parent folder id." }, { status: 400 });
      }
      patch.parentId = pid;
    }
  }
  try {
    const folder = updateLibraryFolder(id, patch);
    return NextResponse.json({ ok: true, folder });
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
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ ok: false, error: "Invalid folder id." }, { status: 400 });
  }
  try {
    const result = deleteLibraryFolder(id);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof LibraryFolderError) {
      return NextResponse.json({ ok: false, error: err.message }, { status: err.status });
    }
    throw err;
  }
}
