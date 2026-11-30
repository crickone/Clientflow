import { NextResponse } from "next/server";
import fs from "node:fs";
import path from "node:path";

import { mediaSecurityHeaders } from "@/lib/api/mediaSecurityHeaders";
import { libraryVideoForToken } from "@/lib/image/libraryVideoServe";
import { verifyRenderToken } from "@/lib/social/renderToken";
import { uploadDir } from "@/lib/video/projects";

export const dynamic = "force-dynamic";

/**
 * Serve one video to Meta (which fetches it itself when an ad is uploaded),
 * by signed token only -- the same scheme as slide images. The token names
 * either "v-<project>-<file>" (a Content Studio video ad; only ad output
 * names are accepted) or "lib-<filename>" (a video in the business's
 * library; served only when that business's library holds it as a video).
 * The names carry no "/": verifyRenderToken refuses any claim with one, so
 * the earlier "v/<project>/<file>" links never verified and Meta got a 404.
 */
export async function GET(_req: Request, props: { params: Promise<{ token: string }> }) {
  const params = await props.params;
  const claim = verifyRenderToken(decodeURIComponent(params.token));
  if (!claim) return NextResponse.json({ ok: false, error: "Not found." }, { status: 404 });

  let file: string | null = null;
  let contentType = "video/mp4";
  const m = /^v-(\d+)-(ad-(?:9x16|1x1)-\d+\.mp4)$/.exec(claim.filename);
  if (m) {
    file = path.join(uploadDir(Number(m[1]), claim.tenantId), m[2]);
  } else {
    const lib = libraryVideoForToken(claim.tenantId, claim.filename);
    if (lib) {
      file = lib.file;
      contentType = lib.contentType;
    }
  }
  if (!file || !fs.existsSync(file)) return NextResponse.json({ ok: false, error: "Not found." }, { status: 404 });
  const stat = fs.statSync(file);
  return new Response(fs.createReadStream(file) as unknown as BodyInit, {
    headers: {
      ...mediaSecurityHeaders(),
      "Content-Type": contentType,
      "Content-Length": String(stat.size),
      "Cache-Control": "private, max-age=3600",
    },
  });
}
