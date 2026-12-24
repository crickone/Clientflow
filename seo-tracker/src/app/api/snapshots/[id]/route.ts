import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/client";
import { getSnapshotById } from "@/lib/tracker/store";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id: rawId } = await context.params;
  const snapshotId = Number(rawId);
  if (!Number.isInteger(snapshotId) || snapshotId <= 0) {
    return NextResponse.json({ error: "Invalid snapshot ID." }, { status: 400 });
  }

  const db = getDb();
  const snapshot = getSnapshotById(db, snapshotId);
  if (!snapshot) {
    return NextResponse.json({ error: "Snapshot not found." }, { status: 404 });
  }

  // Also fetch sibling snapshot (organic <-> maps) from the same check run & keyword so the SERP drawer shows both tabs immediately
  let sibling = null;
  if (snapshot.keywordId) {
    const otherType = snapshot.searchType === "organic" ? "maps" : "organic";
    const row = db
      .prepare(
        `SELECT id FROM serp_snapshots
         WHERE check_run_id = ? AND keyword_id = ? AND search_type = ?
         LIMIT 1`,
      )
      .get(snapshot.checkRunId, snapshot.keywordId, otherType) as
      | { id: number }
      | undefined;
    if (row) {
      sibling = getSnapshotById(db, row.id);
    }
  }

  return NextResponse.json({
    organicSnapshot: snapshot.searchType === "organic" ? snapshot : sibling,
    mapsSnapshot: snapshot.searchType === "maps" ? snapshot : sibling,
  });
}
