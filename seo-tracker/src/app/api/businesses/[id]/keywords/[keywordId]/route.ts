import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { deleteKeyword, updateKeyword } from "@/lib/tracker/store";

const patchSchema = z.object({
  isActive: z.boolean().optional(),
  location: z.string().trim().min(2).max(140).optional(),
  device: z.enum(["desktop", "mobile"]).optional(),
  tags: z.array(z.string()).optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string; keywordId: string }> },
) {
  const { id: rawId, keywordId: rawKwId } = await context.params;
  const businessId = Number(rawId);
  const keywordId = Number(rawKwId);
  if (!Number.isInteger(businessId) || !Number.isInteger(keywordId)) {
    return NextResponse.json({ error: "Invalid ID." }, { status: 400 });
  }

  try {
    const json = await request.json();
    const parsed = patchSchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid payload." },
        { status: 400 },
      );
    }

    const db = getDb();
    const updated = updateKeyword(db, businessId, keywordId, parsed.data);
    if (!updated) {
      return NextResponse.json({ error: "Keyword not found." }, { status: 404 });
    }
    return NextResponse.json({ keyword: updated });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update keyword." },
      { status: 400 },
    );
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string; keywordId: string }> },
) {
  const { id: rawId, keywordId: rawKwId } = await context.params;
  const businessId = Number(rawId);
  const keywordId = Number(rawKwId);
  if (!Number.isInteger(businessId) || !Number.isInteger(keywordId)) {
    return NextResponse.json({ error: "Invalid ID." }, { status: 400 });
  }

  const db = getDb();
  const ok = deleteKeyword(db, businessId, keywordId);
  if (!ok) {
    return NextResponse.json({ error: "Keyword not found." }, { status: 404 });
  }
  return NextResponse.json({ deleted: true });
}
