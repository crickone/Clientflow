import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/client";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const db = getDb();
    const row = db.prepare("SELECT 1 as ok").get() as { ok: number };
    return NextResponse.json({
      status: "ok",
      db: row.ok === 1,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return NextResponse.json(
      {
        status: "error",
        message: err instanceof Error ? err.message : "Database unavailable",
      },
      { status: 500 },
    );
  }
}
