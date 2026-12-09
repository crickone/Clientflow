import { guard } from "@/lib/api/guard";
import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";

import { streamMediaRangeResponse } from "@/lib/api/rangeStream";
import { getProject, uploadDir } from "@/lib/video/projects";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  props: { params: Promise<{ id: string }> },
) {
  const params = await props.params;
  const __auth = await guard("user");
  if (__auth) return __auth;
  const id = Number(params.id);
  const project = getProject(id);
  if (!project || !project.outputFilename) {
    return NextResponse.json(
      { ok: false, error: "No output rendered yet." },
      { status: 404 },
    );
  }

  // A video ad renders more than one size; ?file= names one of them. Only
  // the ad output names are accepted, so this cannot read anything else in
  // the folder.
  const url = new URL(req.url);
  const asked = url.searchParams.get("file");
  const name =
    asked && /^ad-(9x16|1x1)-\d+\.mp4$/.test(asked)
      ? asked
      : project.outputFilename;
  const filePath = path.join(uploadDir(id), name);
  if (!fs.existsSync(filePath)) {
    return NextResponse.json(
      { ok: false, error: "Output file missing on disk." },
      { status: 404 },
    );
  }

  const download = url.searchParams.get("download") === "1";
  const safeName =
    project.name.replace(/[^a-zA-Z0-9-_ ]/g, "").trim() || "video-reel";
  const contentDisposition = download
    ? `attachment; filename="${safeName}.mp4"`
    : null;

  return streamMediaRangeResponse(req, filePath, {
    contentType: "video/mp4",
    cacheControl: "no-store",
    contentDisposition,
  });
}
