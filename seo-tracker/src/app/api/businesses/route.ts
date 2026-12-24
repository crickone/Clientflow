import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { getPortfolioSummary } from "@/lib/tracker/analytics";
import { addKeywordsBulk, createBusiness } from "@/lib/tracker/store";

export const dynamic = "force-dynamic";

const createBusinessSchema = z.object({
  name: z.string().trim().min(1, "Business name is required.").max(120),
  domain: z.string().trim().min(3, "Website domain is required.").max(200),
  gbpName: z.string().trim().max(140).optional().nullable(),
  placeId: z.string().trim().max(120).optional().nullable(),
  defaultLocation: z.string().trim().min(2, "Location is required.").max(140),
  countryCode: z.string().trim().min(2).max(2).optional(),
  languageCode: z.string().trim().min(2).max(5).optional(),
  scheduleCadence: z.enum(["manual", "daily", "weekly"]).optional(),
  scheduleDayOfWeek: z.number().int().min(0).max(6).optional(),
  scheduleHour: z.number().int().min(0).max(23).optional(),
  notes: z.string().trim().max(2000).optional().nullable(),
  initialKeywords: z.array(z.string()).optional(),
});

export async function GET() {
  const db = getDb();
  return NextResponse.json(getPortfolioSummary(db));
}

export async function POST(request: Request) {
  try {
    const json = await request.json();
    const parsed = createBusinessSchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid business payload." },
        { status: 400 },
      );
    }

    const db = getDb();
    const { initialKeywords, ...bizInput } = parsed.data;
    const business = createBusiness(db, bizInput);

    let keywordsAdded = 0;
    if (initialKeywords && initialKeywords.length > 0) {
      const res = addKeywordsBulk(db, business.id, { terms: initialKeywords });
      keywordsAdded = res.added.length;
    }

    return NextResponse.json({ business, keywordsAdded }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create business." },
      { status: 400 },
    );
  }
}
