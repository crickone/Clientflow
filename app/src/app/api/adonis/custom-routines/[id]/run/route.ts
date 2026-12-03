import { guard } from "@/lib/api/guard";
import { getCurrentMembership } from "@/lib/auth";
import { getCurrentTenant } from "@/lib/db/tenant";
import { getAppBaseUrl } from "@/lib/appUrl";
import { runCustomRoutine } from "@/lib/adonis/customRoutinesRunner";
import { listCustomRoutines } from "@/lib/adonis/customRoutinesStore";

export const dynamic = "force-dynamic";

/** Admin-only manual test run for a custom plain-English routine. */
export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await guard("admin");
  if (denied) return denied;
  const membership = getCurrentMembership();
  if (!membership) return Response.json({ ok: false, error: "No active account" }, { status: 401 });

  const { id } = await context.params;
  const routineId = (id ?? "").trim();
  if (!routineId) return Response.json({ ok: false, error: "Missing routine id." }, { status: 400 });

  const tenantId = getCurrentTenant().id;
  const result = await runCustomRoutine(tenantId, routineId, {
    triggeredByUserId: membership.user.id,
    baseUrl: getAppBaseUrl(),
  });

  return Response.json(
    {
      ...result,
      routines: listCustomRoutines(tenantId),
    },
    { status: result.ok ? 200 : 500 },
  );
}
