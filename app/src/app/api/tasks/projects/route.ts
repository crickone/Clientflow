import { NextResponse, type NextRequest } from "next/server";

import { guard } from "@/lib/api/guard";
import { getCurrentMembership } from "@/lib/auth";
import { createProjectForTenant, listProjectsForTenant } from "@/lib/tasks/store";

export const dynamic = "force-dynamic";

export async function GET() {
  const denied = await guard("user");
  if (denied) return denied;
  const m = getCurrentMembership();
  if (!m) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  return NextResponse.json(
    { ok: true, projects: listProjectsForTenant(m.tenant.id) },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(req: NextRequest) {
  const denied = await guard("user");
  if (denied) return denied;
  const m = getCurrentMembership();
  if (!m) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  let body: { name?: string; color?: string; description?: string } = {};
  try {
    body = (await req.json()) ?? {};
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) {
    return NextResponse.json({ ok: false, error: "Project name is required." }, { status: 400 });
  }

  const project = createProjectForTenant({
    tenantId: m.tenant.id,
    name,
    color: typeof body.color === "string" ? body.color : undefined,
    description: typeof body.description === "string" ? body.description : "",
    createdByUserId: m.user.id,
  });

  return NextResponse.json({ ok: true, project });
}
