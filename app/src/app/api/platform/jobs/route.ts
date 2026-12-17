import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { guardPlatform } from "@/lib/platform/auth";
import { recordAudit, requestIp } from "@/lib/platform/audit";
import { snapshotFleetHealth } from "@/lib/platform/healthHistory";
import { latestJobRuns, listJobRuns, recordJobRun } from "@/lib/platform/jobRuns";
import { recomputeLapsedAllTenants } from "@/lib/pipeline/lapse";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const g = guardPlatform(req);
  if (g instanceof Response) return g;
  const sp = req.nextUrl.searchParams;
  const key = sp.get("key") || undefined;
  const limit = Math.min(500, Math.max(1, Math.floor(Number(sp.get("limit")) || 30)));
  return NextResponse.json({ latest: latestJobRuns(), history: listJobRuns({ key, limit }) });
}

const triggerSchema = z.object({
  key: z.string().min(1).max(80),
});

/** Safe, idempotent jobs that an operator can trigger on demand from the Jobs page. */
const TRIGGERABLE_JOBS: Record<string, { label: string; run: () => Promise<unknown> | unknown }> = {
  health_snapshot: { label: "Health snapshot", run: () => snapshotFleetHealth() },
  lapse_sweep: { label: "Lapsed-member sweep", run: () => recomputeLapsedAllTenants() },
};

export async function POST(req: NextRequest) {
  const g = guardPlatform(req);
  if (g instanceof Response) return g;
  const ip = requestIp(req);

  const parsed = triggerSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "Pick a job to run." }, { status: 400 });
  }

  const job = TRIGGERABLE_JOBS[parsed.data.key];
  if (!job) {
    recordAudit({ actorUserId: g.userId, actorEmail: g.email, actorRole: g.role, tenantId: null, action: "jobs.run", detail: { key: parsed.data.key }, ip, ok: false, error: "not manually triggerable" });
    return NextResponse.json({ ok: false, error: "That job runs on its schedule only." }, { status: 400 });
  }

  try {
    const detail = await recordJobRun(parsed.data.key, job.label, job.run);
    recordAudit({ actorUserId: g.userId, actorEmail: g.email, actorRole: g.role, tenantId: null, action: "jobs.run", detail: { key: parsed.data.key, result: detail }, ip });
    return NextResponse.json({ ok: true, latest: latestJobRuns(), history: listJobRuns({ key: parsed.data.key, limit: 30 }) });
  } catch (err) {
    const error = err instanceof Error ? err.message : "Job run failed.";
    recordAudit({ actorUserId: g.userId, actorEmail: g.email, actorRole: g.role, tenantId: null, action: "jobs.run", detail: { key: parsed.data.key }, ip, ok: false, error });
    return NextResponse.json({ ok: false, error }, { status: 500 });
  }
}
