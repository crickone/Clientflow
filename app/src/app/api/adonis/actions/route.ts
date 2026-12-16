import { guard } from "@/lib/api/guard";
import { getCurrentMembership } from "@/lib/auth";
import { getCurrentTenant } from "@/lib/db/tenant";
import { getAutonomyPolicyForTenant, saveAutonomyPolicy } from "@/lib/adonis/autonomyStore";
import {
  computeEarnedTrust,
  computeProactiveKpis30d,
  isProactiveDomain,
} from "@/lib/adonis/proactiveModel";
import {
  countProactiveBuckets,
  dismissTrustDomain,
  expireStaleProactiveActions,
  getDismissedTrustDomains,
  getLastProactiveScanAt,
  listActionsForTrustAndKpis,
  listProactiveActions,
  type ProactiveListTab,
} from "@/lib/adonis/proactiveStore";
import {
  batchApproveSafeActions,
  dismissProactiveAction,
  executeProactiveAction,
} from "@/lib/adonis/proactiveExecutor";
import { runProactiveScan } from "@/lib/adonis/proactiveEngine";
import { runProactiveAttribution } from "@/lib/adonis/proactiveAttribution";

export const dynamic = "force-dynamic";

function parseTab(raw: string | null): ProactiveListTab {
  if (raw === "shadow") return "shadow";
  if (raw === "executed") return "executed";
  return "needs_review";
}

function buildPayload(tenantId: number, tab: ProactiveListTab, domain: string, canAct: boolean) {
  const nowMs = Date.now();
  expireStaleProactiveActions(tenantId, nowMs);
  const policy = getAutonomyPolicyForTenant(tenantId);
  const actions = listProactiveActions(tenantId, { tab, domain, limit: 80 });
  const counts = countProactiveBuckets(tenantId, nowMs);
  const recentRows = listActionsForTrustAndKpis(tenantId, nowMs);
  const dismissedTrust = getDismissedTrustDomains(tenantId);
  const trustScores = computeEarnedTrust(recentRows, policy, dismissedTrust, nowMs);
  const kpis30d = computeProactiveKpis30d(recentRows, nowMs);
  const lastScanAt = getLastProactiveScanAt(tenantId);

  return {
    ok: true,
    actions,
    counts,
    kpis30d,
    trustScores,
    lastScanAt,
    canAct,
  };
}

/** Read proactive Action Queue items, 30-day Verified ROI KPIs, and Earned Trust scores. */
export async function GET(req: Request) {
  const denied = await guard("user");
  if (denied) return denied;
  const membership = getCurrentMembership();
  if (!membership) return Response.json({ ok: false, error: "No active account" }, { status: 401 });

  try {
    const url = new URL(req.url);
    const tab = parseTab(url.searchParams.get("tab"));
    const domain = url.searchParams.get("domain") || "all";
    const tenantId = getCurrentTenant().id;
    return Response.json(buildPayload(tenantId, tab, domain, membership.role === "admin"));
  } catch (err) {
    console.error("[adonis/actions GET]", err);
    return Response.json({ ok: false, error: "Could not load Action Queue." }, { status: 500 });
  }
}

/** Run an on-demand proactive scan + 7-day DB attribution refresh (admin-only). */
export async function POST() {
  const denied = await guard("admin");
  if (denied) return denied;
  const membership = getCurrentMembership();
  if (!membership) return Response.json({ ok: false, error: "No active account" }, { status: 401 });

  try {
    const tenantId = getCurrentTenant().id;
    const scan = await runProactiveScan(tenantId, { forceAdScan: true });
    const verified = runProactiveAttribution(tenantId);
    return Response.json({
      ...buildPayload(tenantId, "needs_review", "all", true),
      scan,
      verified,
    });
  } catch (err) {
    console.error("[adonis/actions POST]", err);
    return Response.json({ ok: false, error: "Proactive scan failed." }, { status: 500 });
  }
}

type PatchBody =
  | { op: "approve"; id: number; editedText?: string }
  | { op: "retry"; id: number; editedText?: string }
  | { op: "dismiss"; id: number }
  | { op: "batch_approve_safe"; ids?: number[] }
  | { op: "promote_autopilot"; domain: string }
  | { op: "dismiss_trust_prompt"; domain: string };

/** Approve, edit-and-approve, dismiss, retry, batch-approve safe items, or promote a trusted routine to Autopilot. */
export async function PATCH(req: Request) {
  const denied = await guard("admin");
  if (denied) return denied;
  const membership = getCurrentMembership();
  if (!membership) return Response.json({ ok: false, error: "No active account" }, { status: 401 });

  let body: PatchBody;
  try {
    body = (await req.json()) as PatchBody;
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON body" }, { status: 400 });
  }

  const tenantId = getCurrentTenant().id;
  const userId = membership.user.id;

  try {
    if (body.op === "approve" || body.op === "retry") {
      const id = Number(body.id);
      if (!Number.isInteger(id) || id <= 0) {
        return Response.json({ ok: false, error: "Valid action id is required." }, { status: 400 });
      }
      const res = await executeProactiveAction(tenantId, id, {
        mode: "human",
        userId,
        editedText: typeof body.editedText === "string" ? body.editedText : undefined,
      });
      if (!res.ok) {
        return Response.json(
          { ok: false, error: res.error || "Could not run action.", action: res.action },
          { status: 400 },
        );
      }
      return Response.json({
        ok: true,
        action: res.action,
        learnedFromEdit: Boolean(res.learnedFromEdit),
        counts: countProactiveBuckets(tenantId),
      });
    }

    if (body.op === "dismiss") {
      const id = Number(body.id);
      if (!Number.isInteger(id) || id <= 0) {
        return Response.json({ ok: false, error: "Valid action id is required." }, { status: 400 });
      }
      const action = dismissProactiveAction(tenantId, id, userId);
      if (!action) return Response.json({ ok: false, error: "Action not found." }, { status: 404 });
      return Response.json({ ok: true, action, counts: countProactiveBuckets(tenantId) });
    }

    if (body.op === "batch_approve_safe") {
      const ids = Array.isArray(body.ids)
        ? body.ids.map(Number).filter((n) => Number.isInteger(n) && n > 0)
        : undefined;
      const batch = await batchApproveSafeActions(tenantId, userId, { ids });
      return Response.json({
        ok: true,
        batch,
        counts: countProactiveBuckets(tenantId),
      });
    }

    if (body.op === "promote_autopilot") {
      if (!isProactiveDomain(body.domain)) {
        return Response.json({ ok: false, error: "Unsupported routine domain." }, { status: 400 });
      }
      const current = getAutonomyPolicyForTenant(tenantId);
      const updated = saveAutonomyPolicy({
        ...current,
        tiers: { ...current.tiers, [body.domain]: "autopilot" },
      });
      return Response.json({ ok: true, policy: updated });
    }

    if (body.op === "dismiss_trust_prompt") {
      if (!isProactiveDomain(body.domain)) {
        return Response.json({ ok: false, error: "Unsupported routine domain." }, { status: 400 });
      }
      dismissTrustDomain(tenantId, body.domain);
      return Response.json({ ok: true });
    }

    return Response.json({ ok: false, error: "Unsupported operation." }, { status: 400 });
  } catch (err) {
    console.error("[adonis/actions PATCH]", err);
    return Response.json({ ok: false, error: "Could not update action." }, { status: 500 });
  }
}
