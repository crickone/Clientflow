"use client";

import Link from "next/link";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";

import { ChartTooltip } from "@/components/charts/ChartTooltip";
import { formatCompactNumber, seriesColor } from "@/lib/charts/chartModel";

export function DonutView({
  data,
  height = 172,
  empty,
  valuePrefix = "",
  locale = "en-IE",
}: {
  data: { label: string; value: number; color?: string; href?: string }[];
  height?: number;
  empty: string;
  valuePrefix?: string;
  locale?: string;
}) {
  const total = data.reduce((s, d) => s + d.value, 0);
  if (total === 0) {
    return <div style={{ padding: "16px 0", color: "var(--text-tertiary)", fontSize: 15 }}>{empty}</div>;
  }

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 20, flexWrap: "wrap" }}>
      <div style={{ position: "relative", width: height, height, minWidth: 0, flexShrink: 0 }}>
        <ResponsiveContainer width="99%" height="100%">
          <PieChart>
            <Pie
              data={data}
              dataKey="value"
              nameKey="label"
              innerRadius="64%"
              outerRadius="92%"
              paddingAngle={3}
              cornerRadius={5}
              stroke="none"
              isAnimationActive={false}
            >
              {data.map((d, i) => (
                <Cell key={d.label} fill={seriesColor(i, d.color)} />
              ))}
            </Pie>
            <Tooltip
              content={
                <ChartTooltip
                  valueFormatter={(v) => `${valuePrefix}${v.toLocaleString(locale)} (${Math.round((v / total) * 100)}%)`}
                />
              }
            />
          </PieChart>
        </ResponsiveContainer>
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "grid",
            placeContent: "center",
            textAlign: "center",
            pointerEvents: "none",
          }}
        >
          <strong
            style={{
              fontSize: 21,
              fontWeight: 700,
              color: "var(--text-primary)",
              fontVariantNumeric: "tabular-nums",
              lineHeight: 1.1,
            }}
          >
            {valuePrefix}{formatCompactNumber(total)}
          </strong>
          <span
            style={{
              fontFamily: "var(--font-mono), monospace",
              fontSize: 10.5,
              letterSpacing: "0.08em",
              textTransform: "uppercase",
              color: "var(--text-tertiary)",
              marginTop: 2,
            }}
          >
            Total
          </span>
        </div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 6, flex: 1, minWidth: 150 }}>
        {data.map((d, i) => {
          const inner = (
            <>
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: "50%",
                  background: seriesColor(i, d.color),
                  flexShrink: 0,
                }}
              />
              <span
                style={{
                  color: "var(--text-secondary)",
                  flex: 1,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {d.label}
              </span>
              <span style={{ color: "var(--text-primary)", fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
                {valuePrefix}{d.value.toLocaleString(locale)}
              </span>
              <span
                style={{
                  color: "var(--text-tertiary)",
                  width: 44,
                  textAlign: "right",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {Math.round((d.value / total) * 1000) / 10}%
              </span>
            </>
          );
          const rowStyle: React.CSSProperties = {
            display: "flex",
            alignItems: "center",
            gap: 9,
            fontSize: 13.5,
          };
          return d.href ? (
            <Link
              key={d.label}
              href={d.href}
              className="donut-legend-row donut-legend-row--link"
              style={rowStyle}
            >
              {inner}
            </Link>
          ) : (
            <div key={d.label} className="donut-legend-row" style={rowStyle}>
              {inner}
            </div>
          );
        })}
      </div>
    </div>
  );
}
