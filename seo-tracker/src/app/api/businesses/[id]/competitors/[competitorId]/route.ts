import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/client";
import { deleteCompetitor } from "@/lib/tracker/store";

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string; competitorId: string }> },
) {
  const { id: rawId, competitorId: rawCompId } = await context.params;
  const businessId = Number(rawId);
  const competitorId = Number(rawCompId);
  if (!Number.isInteger(businessId) || !Number.isInteger(competitorId)) {
    return NextResponse.json({ error: "Invalid ID." }, { status: 400 });
  }

  const db = getDb();
  const ok = deleteCompetitor(db, businessId, competitorId);
  if (!ok) {
    return NextResponse.json({ error: "Competitor not found." }, { status: 404 });
  }
  return NextResponse.json({ deleted: true });
}
