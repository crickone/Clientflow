"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { ArchitecturalVerticalBar } from "./ArchitecturalBarShape";
import { ChartTooltip } from "./ChartTooltip";
import { formatCompactCurrency, formatShortDateLabel } from "@/lib/charts/chartModel";

interface Props {
  data: { day: string; total: number }[];
  height?: number;
  /** Optional ISO day (e.g. Today) highlighted in full accent while sibling context bars sit softly muted. */
  highlightDay?: string;
  currencySymbol?: string;
  locale?: string;
}

export function RevenueBars({ data, height = 220, highlightDay, currencySymbol = "€", locale = "en-IE" }: Props) {
  const avg =
    data.length >= 2
      ? data.reduce((sum, row) => sum + (Number(row.total) || 0), 0) / data.length
      : 0;

  return (
    <div style={{ width: "100%", height, minWidth: 0 }}>
      <ResponsiveContainer width="99%" height="100%">
        <BarChart data={data} margin={{ top: 14, left: 0, right: 8, bottom: 2 }} barCategoryGap="28%">
          <CartesianGrid vertical={false} stroke="var(--hairline)" />
          <XAxis
            dataKey="day"
            tick={{ fontSize: 11, fill: "var(--text-tertiary)" }}
            tickFormatter={(d: string) => (data.length <= 10 ? formatShortDateLabel(d) : d.slice(8))}
            axisLine={false}
            tickLine={false}
            dy={6}
            minTickGap={16}
          />
          <YAxis
            tick={{ fontSize: 11, fill: "var(--text-tertiary)" }}
            axisLine={false}
            tickLine={false}
            width={52}
            tickFormatter={(v: number) => formatCompactCurrency(v, currencySymbol)}
          />
          {avg > 0 && (
            <ReferenceLine
              y={avg}
              stroke="var(--hairline-strong)"
              strokeDasharray="3 4"
              label={{
                value: `Avg ${formatCompactCurrency(Math.round(avg), currencySymbol)}`,
                position: "insideTopRight",
                fill: "var(--text-tertiary)",
                fontSize: 10.5,
              }}
            />
          )}
          <Tooltip
            cursor={{ fill: "color-mix(in srgb, var(--accent) 7%, transparent)", radius: 4 }}
            content={
              <ChartTooltip
                labelFormatter={(l) =>
                  highlightDay && l === highlightDay ? `${formatShortDateLabel(l)} (Selected)` : formatShortDateLabel(l)
                }
                valueFormatter={(v) =>
                  `${currencySymbol}${v.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                }
              />
            }
          />
          <Bar
            dataKey="total"
            name="Revenue"
            fill="var(--accent)"
            maxBarSize={36}
            isAnimationActive={false}
            shape={(props: unknown) => {
              const p = props as {
                x?: number;
                y?: number;
                width?: number;
                height?: number;
                payload?: { day?: string };
              };
              const isMuted = Boolean(highlightDay && p.payload?.day !== highlightDay);
              return (
                <ArchitecturalVerticalBar
                  x={p.x}
                  y={p.y}
                  width={p.width}
                  height={p.height}
                  color="var(--accent)"
                  muted={isMuted}
                  showZeroTick
                />
              );
            }}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
