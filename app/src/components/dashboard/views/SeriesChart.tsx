"use client";

import { useId } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { ArchitecturalVerticalBar } from "@/components/charts/ArchitecturalBarShape";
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
  const singleBarAvg =
    kind === "bar" && !stacked && series.length === 1 && data.length >= 2
      ? data.reduce((sum, row) => sum + (Number(row[series[0]!.key]) || 0), 0) / data.length
      : 0;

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
            ? { fill: "color-mix(in srgb, var(--accent) 7%, transparent)", radius: 4 }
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
                  borderRadius: kind === "bar" && !s.dashed ? 2 : 999,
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
            <BarChart data={data} margin={{ top: 14, left: 0, right: 8, bottom: 2 }} barCategoryGap="28%">
              {common}
              {singleBarAvg > 0 && (
                <ReferenceLine
                  y={singleBarAvg}
                  stroke="var(--hairline-strong)"
                  strokeDasharray="3 4"
                  label={{
                    value: `Avg ${decimals ? Number(singleBarAvg.toFixed(1)) : formatCompactNumber(Math.round(singleBarAvg))}`,
                    position: "insideTopRight",
                    fill: "var(--text-tertiary)",
                    fontSize: 10.5,
                  }}
                />
              )}
              {series.map((s, i) => {
                const col = seriesColor(i, s.color);
                return (
                  <Bar
                    key={s.key}
                    dataKey={s.key}
                    name={s.label}
                    fill={col}
                    stackId={stacked ? "a" : undefined}
                    maxBarSize={36}
                    isAnimationActive={false}
                    shape={(props: unknown) => {
                      const p = props as { x?: number; y?: number; width?: number; height?: number };
                      return (
                        <ArchitecturalVerticalBar
                          x={p.x}
                          y={p.y}
                          width={p.width}
                          height={p.height}
                          color={col}
                          showZeroTick={!stacked && series.length === 1}
                        />
                      );
                    }}
                  />
                );
              })}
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
