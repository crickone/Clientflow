import { guard } from "@/lib/api/guard";
import { NextResponse } from "next/server";
import { streamMediaRangeResponse } from "@/lib/api/rangeStream";
import { resolveOwnedLibraryFile } from "@/lib/image/library";

export const dynamic = "force-dynamic";

export async function GET(req: Request, props: { params: Promise<{ filename: string }> }) {
  const params = await props.params;
  const __auth = await guard("user");
  if (__auth) return __auth;

  let filename: string;
  try {
    filename = decodeURIComponent(params.filename);
  } catch {
    return NextResponse.json({ ok: false, error: "Not found." }, { status: 404 });
  }

  // Ownership check: the on-disk library dir is shared across tenants, so only
  // serve files claimed by this tenant's own DB row.
  const owned = resolveOwnedLibraryFile({ filename });
  if (!owned) {
    return NextResponse.json({ ok: false, error: "Not found." }, { status: 404 });
  }

  return streamMediaRangeResponse(req, owned.filePath, {
    contentType: owned.mimeType,
    contentDisposition: owned.contentDisposition,
    cacheControl: "private, max-age=300",
  });
}
