import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/client";
import {
  getBusinessTrendSeries,
  getKeywordCheckLog,
} from "@/lib/tracker/analytics";
import { getBusiness } from "@/lib/tracker/store";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id: rawId } = await context.params;
  const businessId = Number(rawId);
  if (!Number.isInteger(businessId) || businessId <= 0) {
    return NextResponse.json({ error: "Invalid business ID." }, { status: 400 });
  }

  const db = getDb();
  if (!getBusiness(db, businessId)) {
    return NextResponse.json({ error: "Business not found." }, { status: 404 });
  }

  const { searchParams } = new URL(request.url);
  const kwParam = searchParams.get("keywordId");
  const keywordId = kwParam ? Number(kwParam) : undefined;
  if (kwParam && (!Number.isInteger(keywordId) || (keywordId ?? 0) <= 0)) {
    return NextResponse.json({ error: "Invalid keywordId." }, { status: 400 });
  }

  return NextResponse.json({
    series: getBusinessTrendSeries(db, businessId, keywordId),
    log: keywordId ? getKeywordCheckLog(db, businessId, keywordId) : [],
  });
}
