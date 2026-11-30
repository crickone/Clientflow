import Link from "next/link";
import { Download } from "lucide-react";

import { requireClientPage } from "@/lib/clientAuth";
import { getTenantDbById } from "@/lib/db/tenant";
import { clientReceipts } from "@/lib/receipts/store";
import { STATE_LABEL, dublinYearOf, formatCents, parseYear } from "@/lib/receipts/model";
import { Badge } from "@/components/ui/Badge";
import { Card, PageTitle } from "@/components/clientapp/ui";

export const dynamic = "force-dynamic";

/** The member's receipts, to download one at a time or all at once (for insurance claims and tax relief). */
export default async function ClientReceiptsPage(props: { searchParams?: Promise<{ year?: string }> }) {
  const { clientId, tenantId } = requireClientPage();
  const year = parseYear((await props.searchParams)?.year);
  const thisYear = dublinYearOf(Date.now());
  const rows = clientReceipts(getTenantDbById(tenantId), clientId, year, { member: true });
  const zipHref = `/api/app/receipts.zip${year ? `?year=${year}` : ""}`;
  const tabs: { label: string; value: number | null }[] = [
    { label: "All", value: null },
    { label: String(thisYear), value: thisYear },
    { label: String(thisYear - 1), value: thisYear - 1 },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <PageTitle sub="For health insurance claims and tax relief.">Receipts</PageTitle>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        {tabs.map((t) => (
          <Link
            key={t.label}
            href={t.value ? `/app/receipts?year=${t.value}` : "/app/receipts"}
            className={`btn btn--sm ${t.value === year ? "btn--primary" : "btn--outline"}`}
            aria-current={t.value === year ? "page" : undefined}
          >
            {t.label}
          </Link>
        ))}
        {rows.length > 0 && (
          <a href={zipHref} download className="btn btn--sm btn--secondary" style={{ marginLeft: "auto" }}>
            <Download size={14} /> Download all
          </a>
        )}
      </div>

      {rows.length === 0 ? (
        <Card>
          <div style={{ fontSize: 14, color: "var(--text-primary)", fontWeight: 600 }}>No receipts{year ? ` for ${year}` : ""}</div>
          <div style={{ fontSize: 13, color: "var(--text-secondary)", marginTop: 4 }}>Receipts for what you pay appear here.</div>
        </Card>
      ) : (
        rows.map((r) => (
          <Card key={r.key} style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text-primary)" }}>{r.what}</div>
              <div style={{ fontSize: 12.5, color: "var(--text-secondary)", marginTop: 2 }}>
                {new Date(r.atMs).toLocaleDateString("en-IE", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Dublin" })} · {formatCents(r.amountCents)} · {r.receipt.number}
              </div>
              {r.state !== "paid" && (
                <div style={{ marginTop: 6 }}>
                  <Badge tone={r.state === "part_refunded" ? "warning" : "danger"}>{STATE_LABEL[r.state]}</Badge>
                </div>
              )}
            </div>
            <a href={`/api/app/receipts/${r.receipt.id}/pdf`} download className="btn btn--sm btn--outline" aria-label={`Download receipt ${r.receipt.number}`}>
              <Download size={14} /> PDF
            </a>
          </Card>
        ))
      )}
    </div>
  );
}
