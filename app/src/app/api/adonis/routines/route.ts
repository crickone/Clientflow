import { guard } from "@/lib/api/guard";
import { getCurrentMembership } from "@/lib/auth";
import { getCurrentTenant } from "@/lib/db/tenant";
import {
  getAutonomyPolicy,
  getMorningBriefLastSentDate,
  saveAutonomyPolicy,
} from "@/lib/adonis/autonomyStore";
import type { PartialAutonomyPolicyInput } from "@/lib/adonis/autonomyPolicy";
import { computeEarnedTrust } from "@/lib/adonis/proactiveModel";
import { getDismissedTrustDomains, listActionsForTrustAndKpis } from "@/lib/adonis/proactiveStore";
import { isWhatsAppConfigured } from "@/lib/whatsapp";

export const dynamic = "force-dynamic";

/** Read Adonis Routines & Autonomy Policy for the current workspace. */
export async function GET() {
  const denied = await guard("user");
  if (denied) return denied;
  const membership = getCurrentMembership();
  if (!membership) return Response.json({ ok: false, error: "No active account" }, { status: 401 });
  try {
    const tenantId = getCurrentTenant().id;
    const policy = getAutonomyPolicy();
    const trustScores = computeEarnedTrust(
      listActionsForTrustAndKpis(tenantId),
      policy,
      getDismissedTrustDomains(tenantId),
    );
    return Response.json({
      ok: true,
      policy,
      trustScores,
      lastBriefSentDate: getMorningBriefLastSentDate(),
      whatsappConfigured: isWhatsAppConfigured(),
      canEdit: membership.role === "admin",
    });
  } catch (err) {
    console.error("[adonis/routines GET]", err);
    return Response.json({ ok: false, error: "Could not read routines." }, { status: 500 });
  }
}

/** Update Adonis Routines & Autonomy Policy (admin-only). */
export async function PUT(req: Request) {
  const denied = await guard("admin");
  if (denied) return denied;
  const membership = getCurrentMembership();
  if (!membership) return Response.json({ ok: false, error: "No active account" }, { status: 401 });

  let body: PartialAutonomyPolicyInput;
  try {
    body = (await req.json()) as PartialAutonomyPolicyInput;
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON body" }, { status: 400 });
  }

  try {
    const policy = saveAutonomyPolicy(body);
    return Response.json({ ok: true, policy });
  } catch (err) {
    console.error("[adonis/routines PUT]", err);
    return Response.json({ ok: false, error: "Could not save routines." }, { status: 500 });
  }
}
