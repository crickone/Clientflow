import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/client";
import {
  buildResearchCsv,
  getResearchSessionDetail,
} from "@/lib/research/store";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id: rawId } = await context.params;
  const sessionId = Number(rawId);
  if (!Number.isInteger(sessionId) || sessionId <= 0) {
    return NextResponse.json({ error: "Invalid session ID." }, { status: 400 });
  }

  const db = getDb();
  const detail = getResearchSessionDetail(db, sessionId);
  if (!detail) {
    return NextResponse.json({ error: "Research session not found." }, { status: 404 });
  }

  const csv = buildResearchCsv(detail);
  const safeSlug = detail.session.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${safeSlug || "keyword-research"}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
