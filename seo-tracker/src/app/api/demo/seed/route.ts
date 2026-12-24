import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/client";
import { seedDemoWorkspace } from "@/lib/tracker/demoSeed";

export async function POST() {
  try {
    const db = getDb();
    const res = await seedDemoWorkspace(db);
    return NextResponse.json(res, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load sample data." },
      { status: 500 },
    );
  }
}
