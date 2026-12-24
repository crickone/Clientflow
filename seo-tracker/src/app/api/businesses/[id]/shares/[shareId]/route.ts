import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/client";
import { revokeShareLink } from "@/lib/tracker/store";

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string; shareId: string }> },
) {
  const { id: rawId, shareId: rawShareId } = await context.params;
  const businessId = Number(rawId);
  const shareId = Number(rawShareId);
  if (!Number.isInteger(businessId) || !Number.isInteger(shareId)) {
    return NextResponse.json({ error: "Invalid ID." }, { status: 400 });
  }

  const db = getDb();
  const ok = revokeShareLink(db, businessId, shareId);
  if (!ok) {
    return NextResponse.json({ error: "Share link not found." }, { status: 404 });
  }
  return NextResponse.json({ revoked: true });
}
