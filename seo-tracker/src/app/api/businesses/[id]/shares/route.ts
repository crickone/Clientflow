import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import {
  createShareLink,
  getBusiness,
  listShareLinks,
} from "@/lib/tracker/store";

export const dynamic = "force-dynamic";

const createShareSchema = z.object({
  label: z.string().trim().min(1).max(120).optional(),
  includeCompetitors: z.boolean().optional(),
  expiresInDays: z.number().int().min(1).max(365).nullable().optional(),
});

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
  if (!getBusiness(db, businessId)) {
    return NextResponse.json({ error: "Business not found." }, { status: 404 });
  }

  return NextResponse.json({ shares: listShareLinks(db, businessId) });
}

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
    const json = await request.json().catch(() => ({}));
    const parsed = createShareSchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid share payload." },
        { status: 400 },
      );
    }

    const share = createShareLink(db, businessId, parsed.data);
    return NextResponse.json({ share }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create share link." },
      { status: 400 },
    );
  }
}
