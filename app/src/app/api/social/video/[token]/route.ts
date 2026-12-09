import { NextResponse } from "next/server";
import fs from "node:fs";
import path from "node:path";

import { mediaSecurityHeaders } from "@/lib/api/mediaSecurityHeaders";
import { libraryVideoForToken } from "@/lib/image/libraryVideoServe";
import { verifyRenderToken } from "@/lib/social/renderToken";
import { uploadDir } from "@/lib/video/projects";

export const dynamic = "force-dynamic";

/**
 * Serve one video to Meta (which fetches it itself when an ad is uploaded) or
 * a short-lived V2V input clip to a generative video provider, by signed token
 * only -- the same scheme as slide images. The token names one of:
 * - "v-<project>-<file>" (a Content Studio video ad; only ad output names)
 * - "e-<project>-v2v-in-<hex>.mp4" (temporary normalized V2V source clip; no-store)
 * - "lib-<filename>" (a video in the business's library; served only when that
 *   business's library holds it as a video).
 * The names carry no "/": verifyRenderToken refuses any claim with one.
 */
export async function GET(_req: Request, props: { params: Promise<{ token: string }> }) {
  const params = await props.params;
  const claim = verifyRenderToken(decodeURIComponent(params.token));
  if (!claim) return NextResponse.json({ ok: false, error: "Not found." }, { status: 404 });

  let file: string | null = null;
  let contentType = "video/mp4";
  let cacheControl = "private, max-age=3600";
  const m = /^v-(\d+)-(ad-(?:9x16|1x1)-\d+\.mp4)$/.exec(claim.filename);
  const v2v = /^e-(\d+)-(v2v-in-[a-f0-9]+\.mp4)$/.exec(claim.filename);
  if (m) {
    file = path.join(uploadDir(Number(m[1]), claim.tenantId), m[2]);
  } else if (v2v) {
    file = path.join(uploadDir(Number(v2v[1]), claim.tenantId), v2v[2]);
    cacheControl = "private, no-store";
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
      "Cache-Control": cacheControl,
    },
  });
}
