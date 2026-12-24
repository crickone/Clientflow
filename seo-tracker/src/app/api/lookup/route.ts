import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { SerpProviderError } from "@/lib/serp/types";
import { SpendCapExceededError, runQuickLookup } from "@/lib/tracker/runner";

const lookupSchema = z.object({
  businessName: z.string().trim().min(1, "Business name is required.").max(140),
  domain: z.string().trim().min(3, "Website domain is required.").max(200),
  gbpName: z.string().trim().max(140).optional(),
  location: z.string().trim().min(2, "Location is required.").max(140),
  countryCode: z.string().trim().min(2).max(2).optional(),
  languageCode: z.string().trim().min(2).max(5).optional(),
  device: z.enum(["desktop", "mobile"]).optional(),
  terms: z.array(z.string()).min(1, "Enter at least one keyword.").max(10),
});

export async function POST(request: Request) {
  try {
    const json = await request.json();
    const parsed = lookupSchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid lookup payload." },
        { status: 400 },
      );
    }

    const db = getDb();
    const result = await runQuickLookup(db, parsed.data);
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
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Lookup failed." },
      { status: 400 },
    );
  }
}
