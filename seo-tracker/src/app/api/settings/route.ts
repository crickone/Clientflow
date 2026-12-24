import { NextResponse } from "next/server";
import { z } from "zod";
import { isAuthEnabled } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { resolveActiveProvider } from "@/lib/serp/registry";
import {
  getAllSettings,
  getMonthToDateSpendUsd,
  updateSettings,
} from "@/lib/tracker/store";

export const dynamic = "force-dynamic";

const patchSettingsSchema = z.object({
  serp_provider: z.enum(["auto", "dataforseo", "serper", "demo"]).optional(),
  monthly_spend_cap_usd: z.coerce.number().min(1).max(10000).optional(),
  serper_organic_depth: z.coerce.number().int().min(10).max(100).optional(),
  serper_unit_cost_usd: z.coerce.number().min(0.0001).max(1).optional(),
  default_country_code: z.string().trim().min(2).max(2).optional(),
  default_language_code: z.string().trim().min(2).max(5).optional(),
  default_location: z.string().trim().min(2).max(140).optional(),
});

export async function GET() {
  const db = getDb();
  const settings = getAllSettings(db);
  const resolved = resolveActiveProvider(settings);
  return NextResponse.json({
    settings,
    effectiveProvider: resolved.effectiveMode,
    providerLabel: resolved.provider.label,
    configuredProviders: resolved.configuredProviders,
    mtdSpendUsd: getMonthToDateSpendUsd(db),
    authEnabled: isAuthEnabled(),
  });
}

export async function PATCH(request: Request) {
  try {
    const json = await request.json();
    const parsed = patchSettingsSchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid settings." },
        { status: 400 },
      );
    }

    const patch: Record<string, string> = {};
    for (const [key, val] of Object.entries(parsed.data)) {
      if (val !== undefined) {
        patch[key] =
          key === "default_country_code"
            ? String(val).toUpperCase()
            : key === "default_language_code"
              ? String(val).toLowerCase()
              : String(val);
      }
    }

    const db = getDb();
    const updated = updateSettings(db, patch);
    const resolved = resolveActiveProvider(updated);

    return NextResponse.json({
      settings: updated,
      effectiveProvider: resolved.effectiveMode,
      providerLabel: resolved.provider.label,
      configuredProviders: resolved.configuredProviders,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save settings." },
      { status: 400 },
    );
  }
}
