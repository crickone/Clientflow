import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/client";
import {
  saveQuickLookupAsBusiness,
  type QuickLookupResult,
} from "@/lib/tracker/runner";

export async function POST(request: Request) {
  try {
    const payload = (await request.json()) as QuickLookupResult;
    if (
      !payload ||
      typeof payload.businessName !== "string" ||
      typeof payload.domain !== "string" ||
      !Array.isArray(payload.results) ||
      payload.results.length === 0
    ) {
      return NextResponse.json(
        { error: "Invalid lookup result payload." },
        { status: 400 },
      );
    }

    const db = getDb();
    const saved = saveQuickLookupAsBusiness(db, payload);
    return NextResponse.json(saved, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save business." },
      { status: 400 },
    );
  }
}
