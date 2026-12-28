import { guard } from "@/lib/api/guard";
import { NextResponse } from "next/server";
import { getCurrentMembership } from "@/lib/auth";
import {
  ingestLibraryFile,
  LibraryPolicyError,
  listLibraryAssets,
  listLibraryFolders,
} from "@/lib/image/library";
import { queuePhotoIndexing } from "@/lib/image/photoIndex";
import {
  resolveLibraryUploadPolicy,
  SUPPORTED_LIBRARY_TYPES_MESSAGE,
} from "@/lib/image/libraryPolicy";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  const __auth = await guard("user");
  if (__auth) return __auth;
  const assets = listLibraryAssets();
  const folders = listLibraryFolders();
  return NextResponse.json({ ok: true, assets, folders });
}

export async function POST(req: Request) {
  const __auth = await guard("user");
  if (__auth) return __auth;
  let form: FormData;
  try {
    form = await req.formData();
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid form data.";
    return NextResponse.json({ ok: false, error: message }, { status: 400 });
  }

  const files = form
    .getAll("file")
    .filter((v): v is File => v instanceof File && v.size > 0);

  if (files.length === 0) {
    return NextResponse.json(
      { ok: false, error: "No files supplied." },
      { status: 400 },
    );
  }

  // Validate every uploaded file against the canonical allow-list before
  // writing anything so a disallowed file (.html, .svg, etc.) never leaves a
  // partial batch behind.
  for (const file of files) {
    const spec = resolveLibraryUploadPolicy({
      filename: file.name,
      mimeType: file.type,
    });
    if (!spec) {
      const label = file.type || file.name || "unknown file";
      return NextResponse.json(
        {
          ok: false,
          error: `Unsupported file type: ${label}. ${SUPPORTED_LIBRARY_TYPES_MESSAGE}`,
        },
        { status: 400 },
      );
    }
  }

  const label = String(form.get("label") ?? "").trim() || null;
  const rawFolderId = form.get("folderId");
  const parsedFolderId =
    rawFolderId != null && String(rawFolderId).trim() !== ""
      ? Number(rawFolderId)
      : null;
  const folderId =
    parsedFolderId != null && Number.isInteger(parsedFolderId) && parsedFolderId > 0
      ? parsedFolderId
      : null;
  const widthsRaw = form.getAll("width").map((v) => Number(v));
  const heightsRaw = form.getAll("height").map((v) => Number(v));

  const created = [];
  try {
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const rawBuf = Buffer.from(await file.arrayBuffer());
      const clientWidth = Number.isFinite(widthsRaw[i]) ? widthsRaw[i] : null;
      const clientHeight = Number.isFinite(heightsRaw[i]) ? heightsRaw[i] : null;
      const row = await ingestLibraryFile({
        buffer: rawBuf,
        originalName: file.name,
        mimeType: file.type || null,
        label,
        folderId,
        width: clientWidth,
        height: clientHeight,
        optimizeImage: true,
      });
      created.push(row);
    }
  } catch (err) {
    if (err instanceof LibraryPolicyError) {
      return NextResponse.json({ ok: false, error: err.message }, { status: err.status });
    }
    throw err;
  }

  const tenantId = getCurrentMembership()?.tenant.id;
  if (tenantId) {
    const newMediaIds = created
      .filter((a) => a.kind === "image" || a.kind === "video")
      .map((a) => a.id);
    if (newMediaIds.length > 0) queuePhotoIndexing(tenantId, newMediaIds);
  }

  return NextResponse.json({ ok: true, assets: created });
}
