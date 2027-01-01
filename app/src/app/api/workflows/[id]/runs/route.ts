import { NextResponse, type NextRequest } from "next/server";

import { guard } from "@/lib/api/guard";
import { getWorkflowBySlugOrId, listWorkflowRuns } from "@/lib/workflows/store";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const denied = await guard("user");
  if (denied) return denied;
  const { id } = await ctx.params;
  const existing = getWorkflowBySlugOrId(id);
  if (!existing) return NextResponse.json({ ok: false, error: "Workflow not found." }, { status: 404 });

  const status = req.nextUrl.searchParams.get("status") ?? "all";
  const runs = listWorkflowRuns(existing.id, status, 80);
  return NextResponse.json({ ok: true, runs }, { headers: { "Cache-Control": "no-store" } });
}
