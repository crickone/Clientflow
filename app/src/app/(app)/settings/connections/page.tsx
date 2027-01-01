import { Suspense } from "react";
import Link from "next/link";
import { ArrowRight, KeyRound, Sparkles } from "lucide-react";

import { PageHeader } from "@/components/layout/PageHeader";
import { ConnectionsGrid } from "@/components/onboarding/ConnectionsGrid";
import { PaymentRoutingCard } from "@/components/settings/PaymentRoutingCard";
import { getCurrentMembership, requireAdminPage } from "@/lib/auth";
import { getTenantBillingRailState } from "@/lib/memberships/billingRail";
import { getIntegrationTiles } from "@/lib/onboarding/connections";

export const dynamic = "force-dynamic";
export const metadata = { title: "Connections | AdonisAgent" };

export default async function SettingsConnectionsPage() {
  await requireAdminPage();
  const membership = getCurrentMembership();
  const tenantId = membership?.tenant.id ?? 0;
  const tiles = getIntegrationTiles(tenantId, "/settings/connections");
  const railState = tenantId ? getTenantBillingRailState(tenantId) : null;
  const connectedCount = tiles.filter((t) => t.connected).length;

  return (
    <div className="app-page">
      <PageHeader
        eyebrow="Settings"
        title="Connections"
        subtitle={`${connectedCount} of ${tiles.length} tools connected. Click any tile to connect or manage.`}
        actions={
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Link href="/onboarding?step=tools" className="btn btn--secondary btn--sm">
              <Sparkles size={14} /> Guided setup
            </Link>
            <Link href="/settings/api-keys" className="btn btn--ghost btn--sm">
              <KeyRound size={14} /> API keys <ArrowRight size={13} />
            </Link>
          </div>
        }
      />

      {railState && <PaymentRoutingCard state={railState} />}

      <section className="ui-card" style={{ padding: "28px 24px" }}>
        <Suspense fallback={null}>
          <ConnectionsGrid tiles={tiles} variant="settings" showSearch />
        </Suspense>
      </section>
    </div>
  );
}
