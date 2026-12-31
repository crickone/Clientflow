import Link from "next/link";
import { WidgetEmpty } from "./WidgetEmpty";

export interface VoucherActivityRowView {
  id: string;
  kind: "bought" | "redeemed";
  dateLabel: string;
  timeLabel: string;
  code: string | null;
  personName: string;
  clientId: number | null;
  detail: string;
  amountLabel: string;
}

export function VoucherActivityView({
  rows,
  totalCount,
  empty,
}: {
  rows: VoucherActivityRowView[];
  totalCount: number;
  empty: string;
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
              <th>Event</th>
              <th>Code</th>
              <th>Customer</th>
              <th>Details</th>
              <th className="dt-num">Amount</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const isBought = r.kind === "bought";
              return (
                <tr key={r.id}>
                  <td className="dt-nowrap">
                    <div className="dt-cell">
                      <span className="dt-title">{r.dateLabel}</span>
                      <span className="dt-meta">{r.timeLabel}</span>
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
                        background: isBought
                          ? "var(--accent-soft, rgba(59,130,246,0.14))"
                          : "var(--surface-2)",
                        color: isBought ? "var(--accent)" : "var(--text-secondary)",
                        border: "1px solid var(--hairline)",
                      }}
                    >
                      {isBought ? "Bought" : "Redeemed"}
                    </span>
                  </td>
                  <td className="dt-mono dt-nowrap">
                    {r.code ? (
                      <Link
                        href={`/vouchers/${encodeURIComponent(r.code)}`}
                        style={{ color: "var(--text-primary)", textDecoration: "none" }}
                      >
                        {r.code}
                      </Link>
                    ) : (
                      <span className="dt-muted">Pending</span>
                    )}
                  </td>
                  <td className="dt-nowrap">
                    {r.clientId != null ? (
                      <Link
                        href={`/clients/${r.clientId}`}
                        style={{ color: "var(--text-primary)", fontWeight: 500, textDecoration: "none" }}
                      >
                        {r.personName}
                      </Link>
                    ) : (
                      <span>{r.personName}</span>
                    )}
                  </td>
                  <td className="dt-muted">{r.detail}</td>
                  <td className="dt-num dt-nowrap">
                    <span className="dt-title">{r.amountLabel}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {totalCount > rows.length && (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12.5, color: "var(--text-tertiary)", paddingTop: 2 }}>
          <span>
            Showing latest {rows.length} of {totalCount} voucher events
          </span>
          <Link href="/vouchers" style={{ color: "var(--text-secondary)", fontWeight: 500, textDecoration: "underline" }}>
            Open Gift Vouchers
          </Link>
        </div>
      )}
    </div>
  );
}
