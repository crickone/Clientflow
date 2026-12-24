import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/client";
import { runDueSchedules } from "@/lib/scheduler/ticker";

export async function POST(request: Request) {
  const expected = process.env.CRON_SECRET?.trim();
  if (!expected) {
    return NextResponse.json(
      { error: "CRON_SECRET is not configured on the server." },
      { status: 503 },
    );
  }

  const authHeader = request.headers.get("authorization") || "";
  if (authHeader !== `Bearer ${expected}`) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const db = getDb();
  const result = await runDueSchedules(db);
  return NextResponse.json(result);
}
