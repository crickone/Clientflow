import Link from "next/link";

import { computeBarWidths } from "@/lib/charts/chartModel";
import { ARCHITECTURAL_BAR_TRACK, architecturalHorizontalFillStyle } from "@/lib/charts/barStyle";
import { WidgetEmpty } from "./WidgetEmpty";

export type BarRow = { label: string; value: number; display?: string; sub?: string; href?: string };

export function BarListView({ rows, empty, max }: { rows: BarRow[]; empty: string; max?: number }) {
  if (rows.length === 0) {
    return <WidgetEmpty text={empty} />;
  }
  const { widths } =
    max !== undefined
      ? { widths: rows.map((r) => Math.min(100, Math.max(0, (r.value / Math.max(1, max)) * 100))) }
      : computeBarWidths(rows.map((r) => r.value), { minVisiblePct: 4 });
  const peakVal = Math.max(...rows.map((r) => r.value), 0);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {rows.map((r, i) => {
        const label = (
          <div style={{ minWidth: 0 }}>
            <div
              title={r.label}
              style={{
                fontSize: 13.5,
                color: "var(--text-secondary)",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {r.label}
            </div>
            {r.sub && (
              <div
                style={{
                  fontSize: 12,
                  color: "var(--text-tertiary)",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {r.sub}
              </div>
            )}
          </div>
        );
        const inner = (
          <>
            {label}
            <div style={ARCHITECTURAL_BAR_TRACK}>
              <div
                className="bar-grow"
                style={architecturalHorizontalFillStyle({
                  widthPct: widths[i],
                  emphasized: peakVal > 0 && r.value === peakVal,
                })}
              />
            </div>
            <div
              style={{
                fontSize: 13.5,
                color: "var(--text-primary)",
                textAlign: "right",
                fontWeight: 600,
                fontVariantNumeric: "tabular-nums",
              }}
            >
              {r.display ?? r.value.toLocaleString("en-IE")}
            </div>
          </>
        );
        const rowStyle: React.CSSProperties = {
          display: "grid",
          gridTemplateColumns: "minmax(96px, 36%) 1fr minmax(40px, auto)",
          gap: 12,
          alignItems: "center",
        };
        return r.href ? (
          <Link
            key={`${r.label}:${i}`}
            href={r.href}
            className="bar-list-row bar-list-row--link"
            style={rowStyle}
          >
            {inner}
          </Link>
        ) : (
          <div key={`${r.label}:${i}`} className="bar-list-row" style={rowStyle}>
            {inner}
          </div>
        );
      })}
    </div>
  );
}
