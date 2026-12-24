import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/client";
import {
  deleteResearchSession,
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
  return NextResponse.json(detail);
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id: rawId } = await context.params;
  const sessionId = Number(rawId);
  if (!Number.isInteger(sessionId) || sessionId <= 0) {
    return NextResponse.json({ error: "Invalid session ID." }, { status: 400 });
  }

  const db = getDb();
  const ok = deleteResearchSession(db, sessionId);
  if (!ok) {
    return NextResponse.json({ error: "Research session not found." }, { status: 404 });
  }
  return NextResponse.json({ deleted: true });
}
