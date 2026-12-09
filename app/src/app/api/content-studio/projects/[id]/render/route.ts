import { guard } from "@/lib/api/guard";
import { NextResponse } from "next/server";
import { canRenderProject, getProject, runRender } from "@/lib/video/projects";

export const dynamic = "force-dynamic";
export const maxDuration = 600;

export async function POST(
  req: Request,
  props: { params: Promise<{ id: string }> },
) {
  const params = await props.params;
  const __auth = await guard("user");
  if (__auth) return __auth;
  const id = Number(params.id);
  const project = getProject(id);
  if (!project) {
    return NextResponse.json(
      { ok: false, error: "Project not found." },
      { status: 404 },
    );
  }

  let useSavedPlan = false;
  try {
    const body = await req.json();
    if (body && typeof body.useSavedPlan === "boolean") {
      useSavedPlan = body.useSavedPlan;
    }
  } catch {
    // Body is optional. POST with no JSON triggers a fresh Claude plan if needed.
  }

  const check = canRenderProject(project, { useSavedPlan });
  if (!check.ok) {
    return NextResponse.json(
      { ok: false, error: check.error },
      { status: check.status },
    );
  }

  runRender(id, { useSavedPlan });
  return NextResponse.json({ ok: true });
}
