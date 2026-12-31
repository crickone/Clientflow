import Link from "next/link";
import { WidgetEmpty } from "./WidgetEmpty";

export interface SalesLedgerRowView {
  id: string;
  dateLabel: string;
  timeLabel: string;
  clientId: number | null;
  clientName: string;
  itemLabel: string;
  itemHref?: string;
  categoryLabel: string;
  paymentTypeLabel: string;
  isRecurring: boolean;
  paymentRailLabel: string;
  amountLabel: string;
  refundNote: string | null;
  state: "paid" | "partially_refunded" | "refunded";
}

export function SalesLedgerView({
  rows,
  totalCount,
  empty,
  moreHref = "/payments",
  moreLabel = "View all sales & drill down",
}: {
  rows: SalesLedgerRowView[];
  totalCount: number;
  empty: string;
  moreHref?: string;
  moreLabel?: string;
}) {
  if (rows.length === 0) {
    return <WidgetEmpty text={empty} />;
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div
        style={
          {
            overflowX: "auto",
            "--dt-pad-x": "10px",
            "--dt-row-y": "9px",
            "--dt-head-y": "8px",
          } as React.CSSProperties
        }
      >
        <table className="dt">
          <thead>
            <tr>
              <th>Date</th>
              <th>Customer</th>
              <th>What they bought</th>
              <th>Type</th>
              <th>Paid via</th>
              <th className="dt-num">Amount</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="dt-nowrap">
                  <div className="dt-cell">
                    <span className="dt-title">{r.dateLabel}</span>
                    <span className="dt-meta">{r.timeLabel}</span>
                  </div>
                </td>
                <td className="dt-nowrap">
                  {r.clientId != null ? (
                    <Link
                      href={`/clients/${r.clientId}`}
                      style={{ color: "var(--text-primary)", fontWeight: 500, textDecoration: "none" }}
                    >
                      {r.clientName}
                    </Link>
                  ) : (
                    <span>{r.clientName}</span>
                  )}
                </td>
                <td>
                  <div className="dt-cell">
                    {r.itemHref ? (
                      <Link
                        href={r.itemHref}
                        className="dt-title"
                        style={{ color: "var(--text-primary)", textDecoration: "none" }}
                      >
                        {r.itemLabel}
                      </Link>
                    ) : (
                      <span className="dt-title">{r.itemLabel}</span>
                    )}
                    <span className="dt-meta">{r.categoryLabel}</span>
                  </div>
                </td>
                <td className="dt-nowrap">
                  <span
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      padding: "2px 8px",
                      borderRadius: 999,
                      fontSize: 11.5,
                      fontWeight: 500,
                      background: r.isRecurring ? "var(--accent-soft, rgba(16,185,129,0.12))" : "var(--surface-2)",
                      color: r.isRecurring ? "var(--accent)" : "var(--text-secondary)",
                      border: "1px solid var(--hairline)",
                    }}
                  >
                    {r.paymentTypeLabel}
                  </span>
                </td>
                <td className="dt-nowrap dt-muted">{r.paymentRailLabel}</td>
                <td className="dt-num dt-nowrap">
                  <div className="dt-cell" style={{ alignItems: "flex-end" }}>
                    <span
                      className="dt-title"
                      style={
                        r.state === "refunded"
                          ? { textDecoration: "line-through", color: "var(--text-tertiary)" }
                          : undefined
                      }
                    >
                      {r.amountLabel}
                    </span>
                    {r.refundNote && (
                      <span className="dt-meta" style={{ color: "var(--warning, #d97706)" }}>
                        {r.refundNote}
                      </span>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {totalCount > rows.length && (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12.5, color: "var(--text-tertiary)", paddingTop: 2 }}>
          <span>
            Showing latest {rows.length} of {totalCount} sales
          </span>
          <Link href={moreHref} style={{ color: "var(--text-secondary)", fontWeight: 500, textDecoration: "underline" }}>
            {moreLabel}
          </Link>
        </div>
      )}
    </div>
  );
}
