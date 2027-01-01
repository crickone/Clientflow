import { notFound, redirect } from "next/navigation";

import { getCurrentMembership, requireAdminPage } from "@/lib/auth";
import { controlSqlite } from "@/lib/db/control";
import { getTenantLocaleFor } from "@/lib/locale/regionStore";
import { completeCapture, DEV_TOKENS } from "@/lib/billing/capture";
import { resolvePaymentProviderName } from "@/lib/payments/stripeProviderModel";
import { Card, CardLabel } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";

export const dynamic = "force-dynamic";

function isDevPayAllowed(): boolean {
  return process.env.NODE_ENV !== "production" && resolvePaymentProviderName(process.env) === "dev";
}

/** DEV-ONLY simulated hosted payment page (the DevProvider's "gateway"). */
export default async function DevPayPage(props: { params: Promise<{ ref: string }> }) {
  if (!isDevPayAllowed()) notFound();
  const params = await props.params;
  await requireAdminPage();
  const membership = getCurrentMembership();
  if (!membership) notFound();
  const s = controlSqlite
    .prepare("SELECT ref, tenant_id, amount_cents, status FROM capture_sessions WHERE ref = ?")
    .get(params.ref) as { ref: string; tenant_id: number; amount_cents: number | null; status: string } | undefined;
  if (!s || s.status !== "pending" || s.tenant_id !== membership.tenant.id) notFound();

  async function decide(formData: FormData) {
    "use server";
    if (!isDevPayAllowed()) notFound();
    await requireAdminPage();
    const mm = getCurrentMembership();
    if (!mm) notFound();
    const row = controlSqlite
      .prepare("SELECT tenant_id, status FROM capture_sessions WHERE ref = ?")
      .get(params.ref) as { tenant_id: number; status: string } | undefined;
    if (!row || row.status !== "pending" || row.tenant_id !== mm.tenant.id) notFound();
    const outcome = String(formData.get("outcome"));
    const { returnTo } = await completeCapture(params.ref, {
      ok: outcome !== "cancel",
      token: outcome === "approve" ? DEV_TOKENS.ok : DEV_TOKENS.decline,
      last4: outcome === "approve" ? "4242" : "0002",
      expiry: "12/29",
      chargeRef: outcome === "approve" ? `dev_cap_${params.ref.slice(-6)}` : undefined,
    });
    redirect(returnTo);
  }

  const tl = getTenantLocaleFor(s.tenant_id);

  return (
    <div className="app-page" style={{ maxWidth: 480 }}>
      <Card style={{ padding: 28 }}>
        <CardLabel>Dev payment gateway (simulated)</CardLabel>
        <h1 style={{ fontSize: 23, margin: "6px 0 4px", color: "var(--text-primary)" }}>
          {s.amount_cents != null ? `Pay ${tl.formatCentsExact(s.amount_cents)}` : "Save card"}
        </h1>
        <p style={{ color: "var(--text-secondary)", fontSize: 14.5, lineHeight: 1.55 }}>
          No real gateway is configured — choose an outcome to simulate the hosted card page.
        </p>
        <form action={decide} style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 18 }}>
          <Button name="outcome" value="approve" variant="primary" style={{ width: "100%" }}>
            Approve (card ending 4242)
          </Button>
          <Button name="outcome" value="save-failing" variant="outline" style={{ width: "100%" }}>
            Save a card that declines later
          </Button>
          <Button name="outcome" value="cancel" variant="ghost" size="sm" style={{ width: "100%" }}>
            Cancel
          </Button>
        </form>
      </Card>
    </div>
  );
}
