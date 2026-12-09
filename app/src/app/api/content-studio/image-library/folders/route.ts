import { guard } from "@/lib/api/guard";
import { NextResponse } from "next/server";
import {
  createLibraryFolder,
  LibraryFolderError,
  listLibraryFolders,
} from "@/lib/image/library";

export const dynamic = "force-dynamic";

export async function GET() {
  const __auth = await guard("user");
  if (__auth) return __auth;
  return NextResponse.json({ ok: true, folders: listLibraryFolders() });
}

export async function POST(req: Request) {
  const __auth = await guard("user");
  if (__auth) return __auth;
  let body: { name?: unknown; parentId?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }
  const name = typeof body.name === "string" ? body.name : "";
  let parentId: number | null = null;
  if (body.parentId !== null && body.parentId !== undefined && body.parentId !== "") {
    const pid = Number(body.parentId);
    if (!Number.isInteger(pid) || pid <= 0) {
      return NextResponse.json({ ok: false, error: "Invalid parent folder id." }, { status: 400 });
    }
    parentId = pid;
  }
  try {
    const folder = createLibraryFolder(name, parentId);
    return NextResponse.json({ ok: true, folder }, { status: 201 });
  } catch (err) {
    if (err instanceof LibraryFolderError) {
      return NextResponse.json({ ok: false, error: err.message }, { status: err.status });
    }
    throw err;
  }
}
