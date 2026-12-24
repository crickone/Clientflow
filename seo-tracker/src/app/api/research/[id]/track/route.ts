import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { sendResearchKeywordsToTracker } from "@/lib/research/store";

const trackSchema = z.object({
  businessId: z.number().int().positive("Select a business to track keywords under."),
  clusterId: z.number().int().positive().optional(),
  keywordIds: z.array(z.number().int().positive()).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id: rawId } = await context.params;
  const sessionId = Number(rawId);
  if (!Number.isInteger(sessionId) || sessionId <= 0) {
    return NextResponse.json({ error: "Invalid session ID." }, { status: 400 });
  }

  try {
    const json = await request.json();
    const parsed = trackSchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid payload." },
        { status: 400 },
      );
    }

    const db = getDb();
    const result = sendResearchKeywordsToTracker(db, sessionId, parsed.data);
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to send keywords to tracker." },
      { status: 400 },
    );
  }
}
