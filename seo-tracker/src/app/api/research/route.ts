import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { runKeywordResearch } from "@/lib/research/discover";
import { listResearchSessions } from "@/lib/research/store";
import { SerpProviderError } from "@/lib/serp/types";
import { SpendCapExceededError } from "@/lib/tracker/runner";

export const dynamic = "force-dynamic";

const createResearchSchema = z.object({
  seeds: z.array(z.string()).min(1, "Enter at least one seed topic.").max(5),
  location: z.string().trim().min(2, "Location is required.").max(140),
  countryCode: z.string().trim().min(2).max(2).optional(),
  languageCode: z.string().trim().min(2).max(5).optional(),
  businessId: z.number().int().positive().nullable().optional(),
  title: z.string().trim().max(160).optional(),
});

export async function GET() {
  const db = getDb();
  return NextResponse.json({ sessions: listResearchSessions(db) });
}

export async function POST(request: Request) {
  try {
    const json = await request.json();
    const parsed = createResearchSchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid research payload." },
        { status: 400 },
      );
    }

    const db = getDb();
    const detail = await runKeywordResearch(db, parsed.data);
    return NextResponse.json(detail, { status: 201 });
  } catch (err) {
    if (err instanceof SpendCapExceededError) {
      return NextResponse.json(
        { error: err.message, code: "SPEND_CAP" },
        { status: 402 },
      );
    }
    if (err instanceof SerpProviderError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.code === "UNCONFIGURED" ? 400 : 502 },
      );
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Keyword research failed." },
      { status: 400 },
    );
  }
}
