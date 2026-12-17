import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { guardPlatform } from "@/lib/platform/auth";
import { recordAudit, requestIp } from "@/lib/platform/audit";
import { parseTenantId } from "@/lib/platform/routeTenant";
import { clearStuckGenerations, getTenantHealth, retryFailedQueue, type HealthActionResult } from "@/lib/platform/health";
import { listAlertHistory, listHealthHistory, listOpenAlerts } from "@/lib/platform/healthHistory";

export const dynamic = "force-dynamic";

/**
 * One business's health, and the two repairs worth offering from here.
 *
 * The GET runs the deep integrity check: it is one tenant, on demand, and
 * the question being asked ("is their database sound?") is the whole point
 * of opening the tab. The fleet view deliberately skips it.
 */
export async function GET(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const g = guardPlatform(req);
  if (g instanceof Response) return g;
  const tenantId = parseTenantId(params.id);
  if (!tenantId) {
    return NextResponse.json({ error: "Unknown business" }, { status: 404 });
  }
  const days = Number(req.nextUrl.searchParams.get("history")) || 0;
  const health = getTenantHealth(tenantId, { deep: true });
  return NextResponse.json({
    ...health,
    history: days > 0 ? listHealthHistory(tenantId, Date.now() - days * 86400000) : [],
    alerts: health.alerts,
    openAlerts: listOpenAlerts({ tenantId, includeSnoozed: true }),
    alertHistory: listAlertHistory(tenantId, 30),
  });
}

const bodySchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("clear-stuck") }),
  z.object({ op: z.literal("retry-queue"), queue: z.enum(["nurture", "posts"]) }),
]);

export async function POST(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const g = guardPlatform(req);
  if (g instanceof Response) return g;
  const tenantId = parseTenantId(params.id);
  if (!tenantId) {
    return NextResponse.json({ ok: false, error: "Unknown business" }, { status: 404 });
  }
  const ip = requestIp(req);

  let parsed;
  try {
    parsed = bodySchema.parse(await req.json());
  } catch {
    return NextResponse.json({ ok: false, error: "That request does not make sense." }, { status: 400 });
  }

  const action = `health.${parsed.op}`;
  const result: HealthActionResult =
    parsed.op === "clear-stuck" ? clearStuckGenerations(tenantId) : retryFailedQueue(tenantId, parsed.queue);

  recordAudit({
    actorUserId: g.userId,
    actorEmail: g.email,
    actorRole: g.role,
    tenantId,
    action,
    detail: parsed.op === "retry-queue" ? { queue: parsed.queue } : null,
    ip,
    ok: result.ok,
    error: result.ok ? null : result.error,
  });
  if (!result.ok) return NextResponse.json(result, { status: 400 });
  return NextResponse.json({ ...result, health: getTenantHealth(tenantId, { deep: true }) });
}
