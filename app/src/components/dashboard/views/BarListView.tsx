import Link from "next/link";

import { computeBarWidths } from "@/lib/charts/chartModel";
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

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {rows.map((r, i) => {
        const label = (
          <div style={{ minWidth: 0 }}>
            <div
              title={r.label}
              style={{
                fontSize: 12.5,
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
                  fontSize: 11,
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
        return (
          <div
            key={`${r.label}:${i}`}
            style={{
              display: "grid",
              gridTemplateColumns: "minmax(96px, 36%) 1fr minmax(40px, auto)",
              gap: 12,
              alignItems: "center",
            }}
          >
            {r.href ? (
              <Link href={r.href} style={{ minWidth: 0 }}>
                {label}
              </Link>
            ) : (
              label
            )}
            <div style={{ height: 7, background: "var(--surface-2)", borderRadius: 999, overflow: "hidden" }}>
              <div
                className="bar-grow"
                style={{
                  width: `${widths[i]}%`,
                  height: "100%",
                  borderRadius: 999,
                  background: "linear-gradient(90deg, var(--accent) 0%, var(--accent-hover) 100%)",
                }}
              />
            </div>
            <div
              style={{
                fontSize: 12.5,
                color: "var(--text-primary)",
                textAlign: "right",
                fontWeight: 600,
                fontVariantNumeric: "tabular-nums",
              }}
            >
              {r.display ?? r.value.toLocaleString("en-IE")}
            </div>
          </div>
        );
      })}
    </div>
  );
}
