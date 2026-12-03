import { guard } from "@/lib/api/guard";
import { getCurrentMembership } from "@/lib/auth";
import { getCurrentTenant } from "@/lib/db/tenant";
import {
  createCustomRoutine,
  deleteCustomRoutine,
  listCustomRoutines,
  updateCustomRoutine,
} from "@/lib/adonis/customRoutinesStore";
import type { CustomRoutineInput } from "@/lib/adonis/customRoutinesModel";

export const dynamic = "force-dynamic";

/** List custom plain-English routines for the current studio. */
export async function GET() {
  const denied = await guard("user");
  if (denied) return denied;
  const membership = getCurrentMembership();
  if (!membership) return Response.json({ ok: false, error: "No active account" }, { status: 401 });
  try {
    const tenantId = getCurrentTenant().id;
    return Response.json({
      ok: true,
      routines: listCustomRoutines(tenantId),
      canEdit: membership.role === "admin",
    });
  } catch (err) {
    console.error("[adonis/custom-routines GET]", err);
    return Response.json({ ok: false, error: "Could not load custom routines." }, { status: 500 });
  }
}

/** Create a new custom plain-English routine (admin-only). */
export async function POST(req: Request) {
  const denied = await guard("admin");
  if (denied) return denied;
  const membership = getCurrentMembership();
  if (!membership) return Response.json({ ok: false, error: "No active account" }, { status: 401 });

  let body: CustomRoutineInput;
  try {
    body = (await req.json()) as CustomRoutineInput;
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON body" }, { status: 400 });
  }

  const tenantId = getCurrentTenant().id;
  const res = createCustomRoutine(tenantId, body, membership.user.id);
  if (!res.ok) return Response.json({ ok: false, error: res.error }, { status: 400 });
  return Response.json({ ok: true, routine: res.routine, routines: listCustomRoutines(tenantId) });
}

/** Update or pause/resume an existing custom routine (admin-only). */
export async function PATCH(req: Request) {
  const denied = await guard("admin");
  if (denied) return denied;
  const membership = getCurrentMembership();
  if (!membership) return Response.json({ ok: false, error: "No active account" }, { status: 401 });

  let body: Partial<CustomRoutineInput> & { id?: unknown };
  try {
    body = (await req.json()) as Partial<CustomRoutineInput> & { id?: unknown };
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON body" }, { status: 400 });
  }

  const id = typeof body.id === "string" ? body.id.trim() : "";
  if (!id) return Response.json({ ok: false, error: "Missing routine id." }, { status: 400 });

  const tenantId = getCurrentTenant().id;
  const res = updateCustomRoutine(tenantId, id, body);
  if (!res.ok) return Response.json({ ok: false, error: res.error }, { status: 400 });
  return Response.json({ ok: true, routine: res.routine, routines: listCustomRoutines(tenantId) });
}

/** Delete a custom routine (admin-only). */
export async function DELETE(req: Request) {
  const denied = await guard("admin");
  if (denied) return denied;
  const membership = getCurrentMembership();
  if (!membership) return Response.json({ ok: false, error: "No active account" }, { status: 401 });

  const url = new URL(req.url);
  const id = (url.searchParams.get("id") ?? "").trim();
  if (!id) return Response.json({ ok: false, error: "Missing routine id." }, { status: 400 });

  const tenantId = getCurrentTenant().id;
  const removed = deleteCustomRoutine(tenantId, id);
  if (!removed) return Response.json({ ok: false, error: "Custom routine not found." }, { status: 404 });
  return Response.json({ ok: true, routines: listCustomRoutines(tenantId) });
}
