import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/client";
import { buildRankingsCsv } from "@/lib/reports/csv";
import { getKeywordTable } from "@/lib/tracker/analytics";
import { getBusiness } from "@/lib/tracker/store";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id: rawId } = await context.params;
  const businessId = Number(rawId);
  if (!Number.isInteger(businessId) || businessId <= 0) {
    return NextResponse.json({ error: "Invalid business ID." }, { status: 400 });
  }

  const db = getDb();
  const business = getBusiness(db, businessId);
  if (!business) {
    return NextResponse.json({ error: "Business not found." }, { status: 404 });
  }

  const keywords = getKeywordTable(db, businessId);
  const csv = buildRankingsCsv(
    keywords.map((kw) => ({
      businessName: business.name,
      keyword: kw.term,
      location: kw.location,
      countryCode: kw.countryCode,
      device: kw.device,
      organicRank: kw.organicRank,
      organicDelta: kw.organicDelta,
      organicUrl: kw.organicUrl,
      localPackRank: kw.localPackRank,
      mapsRank: kw.mapsRank,
      mapsDelta: kw.mapsDelta,
      mapsRating: kw.mapsRating,
      mapsReviewCount: kw.mapsReviewCount,
      checkedAt: kw.lastCheckedAt,
    })),
  );

  const safeSlug = business.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const datePart = new Date().toISOString().slice(0, 10);

  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${safeSlug || "seo"}-rankings-${datePart}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
