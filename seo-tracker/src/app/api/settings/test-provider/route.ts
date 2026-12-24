import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { getProviderById, resolveActiveProvider } from "@/lib/serp/registry";
import { getAllSettings } from "@/lib/tracker/store";

const bodySchema = z
  .object({
    provider: z.enum(["dataforseo", "serper", "demo"]).optional(),
  })
  .optional();

export async function POST(request: Request) {
  const db = getDb();
  const settings = getAllSettings(db);

  let requestedProvider: "dataforseo" | "serper" | "demo" | undefined;
  try {
    const text = await request.text();
    if (text.trim()) {
      const parsed = bodySchema.safeParse(JSON.parse(text));
      if (parsed.success) requestedProvider = parsed.data?.provider;
    }
  } catch {
    // ignore empty/invalid body and test active provider
  }

  const provider = requestedProvider
    ? getProviderById(requestedProvider, settings)
    : resolveActiveProvider(settings).provider;

  const result = await provider.testConnection();
  return NextResponse.json({
    provider: provider.id,
    label: provider.label,
    ...result,
  });
}
