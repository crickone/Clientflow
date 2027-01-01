import { NextResponse, type NextRequest } from "next/server";

import { guard } from "@/lib/api/guard";
import { getWorkflowBySlugOrId, listWorkflowRunsPaged } from "@/lib/workflows/store";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const denied = await guard("user");
  if (denied) return denied;
  const { id } = await ctx.params;
  const existing = getWorkflowBySlugOrId(id);
  if (!existing) return NextResponse.json({ ok: false, error: "Workflow not found." }, { status: 404 });

  const sp = req.nextUrl.searchParams;
  const status = sp.get("status") ?? "all";
  const q = sp.get("q") ?? "";
  const stepId = sp.get("stepId") ?? "";
  const offset = Math.max(0, Number(sp.get("offset") ?? 0) || 0);
  const limit = Math.max(1, Math.min(200, Number(sp.get("limit") ?? 50) || 50));

  const { runs, total, hasMore } = listWorkflowRunsPaged(existing.id, { status, q, stepId, offset, limit });
  return NextResponse.json({ ok: true, runs, total, hasMore }, { headers: { "Cache-Control": "no-store" } });
}
