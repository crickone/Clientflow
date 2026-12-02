"use client";

import { useId } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { ChartTooltip } from "@/components/charts/ChartTooltip";
import { formatCompactNumber, formatShortDateLabel, seriesColor } from "@/lib/charts/chartModel";

interface Props {
  data: Record<string, string | number>[];
  xKey: string;
  series: { key: string; label: string; color?: string; dashed?: boolean }[];
  kind?: "line" | "bar";
  stacked?: boolean;
  height?: number;
}

export function SeriesChart({ data, xKey, series, kind = "line", stacked, height = 220 }: Props) {
  const uid = useId().replace(/:/g, "");
  const maxValue = Math.max(0, ...data.flatMap((row) => series.map((s) => Number(row[s.key]) || 0)));
  const decimals = maxValue < 5;

  const common = (
    <>
      <CartesianGrid vertical={false} stroke="var(--hairline)" />
      <XAxis
        dataKey={xKey}
        tick={{ fontSize: 11, fill: "var(--text-tertiary)" }}
        tickFormatter={(v: string) => formatShortDateLabel(String(v))}
        axisLine={false}
        tickLine={false}
        dy={6}
        minTickGap={18}
      />
      <YAxis
        tick={{ fontSize: 11, fill: "var(--text-tertiary)" }}
        axisLine={false}
        tickLine={false}
        width={44}
        allowDecimals={decimals}
        tickFormatter={(v: number) => (decimals ? String(Number(v.toFixed(1))) : formatCompactNumber(v))}
      />
      <Tooltip
        cursor={
          kind === "bar"
            ? { fill: "var(--accent-soft)", radius: 8 }
            : { stroke: "var(--accent)", strokeWidth: 1, strokeDasharray: "3 3" }
        }
        content={<ChartTooltip labelFormatter={(l) => formatShortDateLabel(l)} />}
      />
    </>
  );

  return (
    <div style={{ display: "grid", gap: 8, width: "100%", minWidth: 0 }}>
      {series.length > 1 && (
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 14, fontSize: 12, color: "var(--text-secondary)" }}>
          {series.map((s, i) => (
            <span key={s.key} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <span
                style={{
                  width: s.dashed ? 12 : 8,
                  height: s.dashed ? 2 : 8,
                  borderRadius: 999,
                  background: seriesColor(i, s.color),
                }}
              />
              {s.label}
            </span>
          ))}
        </div>
      )}

      <div style={{ width: "100%", height, minWidth: 0 }}>
        <ResponsiveContainer width="99%" height="100%">
          {kind === "bar" ? (
            <BarChart data={data} margin={{ top: 10, left: 0, right: 8, bottom: 2 }} barCategoryGap="24%">
              <defs>
                {series.map((s, i) => {
                  const col = seriesColor(i, s.color);
                  return (
                    <linearGradient key={s.key} id={`${uid}-b-${i}`} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={col} stopOpacity={0.96} />
                      <stop offset="100%" stopColor={col} stopOpacity={0.65} />
                    </linearGradient>
                  );
                })}
              </defs>
              {common}
              {series.map((s, i) => (
                <Bar
                  key={s.key}
                  dataKey={s.key}
                  name={s.label}
                  fill={`url(#${uid}-b-${i})`}
                  stackId={stacked ? "a" : undefined}
                  radius={stacked ? (i === series.length - 1 ? [6, 6, 0, 0] : undefined) : [6, 6, 0, 0]}
                  maxBarSize={40}
                  isAnimationActive={false}
                />
              ))}
            </BarChart>
          ) : (
            <AreaChart data={data} margin={{ top: 10, left: 0, right: 10, bottom: 2 }}>
              <defs>
                {series.map((s, i) => {
                  const col = seriesColor(i, s.color);
                  return (
                    <linearGradient key={s.key} id={`${uid}-a-${i}`} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={col} stopOpacity={i === 0 ? 0.24 : 0.12} />
                      <stop offset="100%" stopColor={col} stopOpacity={0} />
                    </linearGradient>
                  );
                })}
              </defs>
              {common}
              {series.map((s, i) => {
                const col = seriesColor(i, s.color);
                return (
                  <Area
                    key={s.key}
                    type="monotone"
                    dataKey={s.key}
                    name={s.label}
                    stroke={col}
                    strokeWidth={i === 0 ? 2.25 : 1.75}
                    strokeDasharray={s.dashed ? "4 4" : undefined}
                    fill={s.dashed ? "none" : `url(#${uid}-a-${i})`}
                    dot={data.length <= 2 ? { r: 3.5, fill: col, stroke: "var(--surface-1)", strokeWidth: 2 } : false}
                    activeDot={{ r: 4.5, fill: col, stroke: "var(--surface-1)", strokeWidth: 2 }}
                    isAnimationActive={false}
                  />
                );
              })}
            </AreaChart>
          )}
        </ResponsiveContainer>
      </div>
    </div>
  );
}
