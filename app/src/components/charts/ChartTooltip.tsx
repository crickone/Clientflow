"use client";

import { formatShortDateLabel } from "@/lib/charts/chartModel";

export interface TooltipEntry {
  name?: string;
  value?: number | string;
  color?: string;
  fill?: string;
  stroke?: string;
  dataKey?: string | number;
}

/**
 * Unified Obsidian/Daylight glassmorphic tooltip for all Recharts graphs.
 * Replaces Recharts' unstyled default box with crisp tabular-nums alignment,
 * subtle elevation, and series colour dots.
 */
export function ChartTooltip({
  active,
  payload,
  label,
  valueFormatter,
  labelFormatter,
}: {
  active?: boolean;
  payload?: TooltipEntry[];
  label?: string | number;
  valueFormatter?: (value: number, name: string) => string;
  labelFormatter?: (label: string) => string;
}) {
  if (!active || !payload || payload.length === 0) return null;

  const heading =
    label !== undefined && label !== null && String(label).trim() !== ""
      ? labelFormatter
        ? labelFormatter(String(label))
        : formatShortDateLabel(String(label))
      : null;

  return (
    <div
      style={{
        background: "var(--surface-1)",
        border: "1px solid var(--hairline-strong)",
        borderRadius: 10,
        padding: "9px 12px",
        boxShadow: "var(--shadow-2)",
        minWidth: 136,
        backdropFilter: "blur(12px)",
        display: "grid",
        gap: 6,
      }}
    >
      {heading && (
        <div
          style={{
            fontFamily: "var(--font-mono), monospace",
            fontSize: 10.5,
            letterSpacing: "0.06em",
            textTransform: "uppercase",
            color: "var(--text-tertiary)",
            paddingBottom: 4,
            borderBottom: "1px solid var(--hairline)",
          }}
        >
          {heading}
        </div>
      )}
      <div style={{ display: "grid", gap: 4 }}>
        {payload.map((entry, idx) => {
          const num = Number(entry.value ?? 0);
          const name = String(entry.name ?? entry.dataKey ?? "Value");
          const swatch = entry.color || entry.stroke || entry.fill || "var(--accent)";
          const formatted = valueFormatter
            ? valueFormatter(num, name)
            : Number.isFinite(num)
              ? num.toLocaleString("en-IE")
              : String(entry.value ?? "");
          return (
            <div
              key={`${name}:${idx}`}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 14,
                fontSize: 12.5,
              }}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: 7, color: "var(--text-secondary)" }}>
                <span
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: "50%",
                    background: swatch,
                    flexShrink: 0,
                  }}
                />
                <span>{name}</span>
              </span>
              <strong
                style={{
                  color: "var(--text-primary)",
                  fontWeight: 600,
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {formatted}
              </strong>
            </div>
          );
        })}
      </div>
    </div>
  );
}
