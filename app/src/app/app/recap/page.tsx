import Link from "next/link";
import { ArrowLeft } from "lucide-react";

import { requireClientPage } from "@/lib/clientAuth";
import { getClientAppLogoSrcForTenant } from "@/lib/branding";
import { buildMonthlyRecap } from "@/lib/clientapp/monthlyRecap";
import { MonthlyRecapCard } from "@/components/clientapp/MonthlyRecapCard";

export const dynamic = "force-dynamic";

export default async function ClientMonthlyRecapPage(props: {
  searchParams: Promise<{ month?: string }>;
}) {
  const searchParams = await props.searchParams;
  const { clientId, tenantId } = requireClientPage();
  const recap = buildMonthlyRecap(clientId, searchParams.month);
  const logoSrc = getClientAppLogoSrcForTenant(tenantId);

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <Link
          href="/app"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            fontSize: 13,
            fontWeight: 600,
            color: "var(--text-secondary)",
            textDecoration: "none",
          }}
        >
          <ArrowLeft size={15} />
          <span>Home</span>
        </Link>
        <span style={{ fontSize: 12, color: "var(--text-tertiary)", fontFamily: "var(--font-mono), monospace", letterSpacing: "0.06em" }}>
          MONTHLY RECAP
        </span>
      </div>

      <MonthlyRecapCard recap={recap} logoSrc={logoSrc} />
    </div>
  );
}
