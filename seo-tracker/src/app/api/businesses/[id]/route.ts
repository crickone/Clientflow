import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import {
  getBusinessTrendSeries,
  getCompetitorMatrix,
  getKeywordTable,
} from "@/lib/tracker/analytics";
import {
  deleteBusiness,
  getBusiness,
  listCheckRuns,
  listShareLinks,
  updateBusiness,
} from "@/lib/tracker/store";

export const dynamic = "force-dynamic";

const patchSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  domain: z.string().trim().min(3).max(200).optional(),
  gbpName: z.string().trim().max(140).nullable().optional(),
  placeId: z.string().trim().max(120).nullable().optional(),
  defaultLocation: z.string().trim().min(2).max(140).optional(),
  countryCode: z.string().trim().min(2).max(2).optional(),
  languageCode: z.string().trim().min(2).max(5).optional(),
  scheduleCadence: z.enum(["manual", "daily", "weekly"]).optional(),
  scheduleDayOfWeek: z.number().int().min(0).max(6).optional(),
  scheduleHour: z.number().int().min(0).max(23).optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
});

function parseId(raw: string): number | null {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id: rawId } = await context.params;
  const id = parseId(rawId);
  if (!id) return NextResponse.json({ error: "Invalid business ID." }, { status: 400 });

  const db = getDb();
  const business = getBusiness(db, id);
  if (!business) return NextResponse.json({ error: "Business not found." }, { status: 404 });

  return NextResponse.json({
    business,
    keywords: getKeywordTable(db, id),
    trend: getBusinessTrendSeries(db, id),
    competitorMatrix: getCompetitorMatrix(db, id),
    runs: listCheckRuns(db, id, 25),
    shareLinks: listShareLinks(db, id),
  });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id: rawId } = await context.params;
  const id = parseId(rawId);
  if (!id) return NextResponse.json({ error: "Invalid business ID." }, { status: 400 });

  try {
    const json = await request.json();
    const parsed = patchSchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid update payload." },
        { status: 400 },
      );
    }

    const db = getDb();
    const updated = updateBusiness(db, id, parsed.data);
    if (!updated) return NextResponse.json({ error: "Business not found." }, { status: 404 });
    return NextResponse.json({ business: updated });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update business." },
      { status: 400 },
    );
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id: rawId } = await context.params;
  const id = parseId(rawId);
  if (!id) return NextResponse.json({ error: "Invalid business ID." }, { status: 400 });

  const db = getDb();
  const ok = deleteBusiness(db, id);
  if (!ok) return NextResponse.json({ error: "Business not found." }, { status: 404 });
  return NextResponse.json({ deleted: true });
}
