import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { SerpProviderError } from "@/lib/serp/types";
import { SpendCapExceededError, runBusinessCheck } from "@/lib/tracker/runner";

const checkSchema = z
  .object({
    keywordIds: z.array(z.number().int().positive()).optional(),
    retryRunId: z.number().int().positive().optional(),
  })
  .optional();

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id: rawId } = await context.params;
  const businessId = Number(rawId);
  if (!Number.isInteger(businessId) || businessId <= 0) {
    return NextResponse.json({ error: "Invalid business ID." }, { status: 400 });
  }

  let body: { keywordIds?: number[]; retryRunId?: number } = {};
  try {
    const text = await request.text();
    if (text.trim()) {
      const parsed = checkSchema.safeParse(JSON.parse(text));
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues[0]?.message || "Invalid check options." },
          { status: 400 },
        );
      }
      body = parsed.data ?? {};
    }
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const db = getDb();
  try {
    const result = await runBusinessCheck(db, businessId, {
      trigger: "manual",
      keywordIds: body.keywordIds,
      retryRunId: body.retryRunId,
    });
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof SpendCapExceededError) {
      return NextResponse.json({ error: err.message, code: "SPEND_CAP" }, { status: 402 });
    }
    if (err instanceof SerpProviderError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.code === "UNCONFIGURED" ? 400 : 502 },
      );
    }
    const message = err instanceof Error ? err.message : "Rank check failed.";
    return NextResponse.json(
      { error: message },
      { status: message.includes("not found") ? 404 : 500 },
    );
  }
}
