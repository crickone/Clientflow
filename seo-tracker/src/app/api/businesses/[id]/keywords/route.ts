import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { addKeywordsBulk, getBusiness } from "@/lib/tracker/store";

const bulkSchema = z.object({
  terms: z.array(z.string()).min(1, "Provide at least one keyword."),
  location: z.string().trim().max(140).optional(),
  countryCode: z.string().trim().min(2).max(2).optional(),
  languageCode: z.string().trim().min(2).max(5).optional(),
  device: z.enum(["desktop", "mobile"]).optional(),
  tags: z.array(z.string()).optional(),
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
    const parsed = bulkSchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid keywords payload." },
        { status: 400 },
      );
    }

    const result = addKeywordsBulk(db, businessId, parsed.data);
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to add keywords." },
      { status: 400 },
    );
  }
}
