import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { addCompetitor, getBusiness } from "@/lib/tracker/store";

const createCompetitorSchema = z.object({
  name: z.string().trim().min(1, "Competitor name is required.").max(140),
  domain: z.string().trim().max(200).optional().nullable(),
  gbpName: z.string().trim().max(140).optional().nullable(),
  placeId: z.string().trim().max(120).optional().nullable(),
});

export async function POST(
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

  try {
    const json = await request.json();
    const parsed = createCompetitorSchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid competitor payload." },
        { status: 400 },
      );
    }

    const result = addCompetitor(db, businessId, parsed.data);
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to add competitor." },
      { status: 400 },
    );
  }
}
