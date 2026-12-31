import { NextResponse } from "next/server";

import { guard } from "@/lib/api/guard";
import { getAutomationHistory } from "@/lib/automations/history";
import type { AutomationHistoryStatus } from "@/lib/automations/historyModel";

export const dynamic = "force-dynamic";

const ALLOWED_STATUSES = new Set<string>(["all", "sent", "queued", "failed", "cancelled", "held"]);

export async function GET(
  req: Request,
  context: { params: Promise<{ key: string }> },
) {
  const denied = await guard("user");
  if (denied) return denied;

  const { key } = await context.params;
  const { searchParams } = new URL(req.url);

  const rawStep = searchParams.get("step");
  let messageIndex: number | null = null;
  if (rawStep != null && rawStep !== "" && rawStep !== "all") {
    const parsed = Number(rawStep);
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 50) {
      return NextResponse.json({ ok: false, error: "Invalid message index." }, { status: 400 });
    }
    messageIndex = parsed;
  }

  const rawStatus = (searchParams.get("status") ?? "all").trim().toLowerCase();
  const status = (ALLOWED_STATUSES.has(rawStatus) ? rawStatus : "all") as AutomationHistoryStatus | "all";
  const query = (searchParams.get("q") ?? "").slice(0, 120);
  const rawLimit = Number(searchParams.get("limit"));
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(500, Math.floor(rawLimit)) : 200;

  const data = getAutomationHistory(key, { messageIndex, status, query, limit });
  if (!data) {
    return NextResponse.json({ ok: false, error: "Automation not found." }, { status: 404 });
  }

  return NextResponse.json({ ok: true, ...data });
}
