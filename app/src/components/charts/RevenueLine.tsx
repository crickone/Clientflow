"use client";

import { useId } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { ChartEmpty } from "./ChartEmpty";
import { ChartTooltip } from "./ChartTooltip";
import { formatCompactCurrency, formatShortDateLabel } from "@/lib/charts/chartModel";

export function RevenueLine({ data, height = 260 }: { data: { day: string; total: number }[]; height?: number }) {
  const gradId = `rev-line-${useId().replace(/:/g, "")}`;

  if (!data.some((d) => d.total > 0)) {
    return (
      <ChartEmpty
        height={height}
        title="No revenue in this period"
        body="Payments recorded against sessions, packages and memberships show here."
      />
    );
  }

  return (
    <div style={{ width: "100%", height, minWidth: 0 }}>
      <ResponsiveContainer width="99%" height="100%">
        <AreaChart data={data} margin={{ top: 12, left: 0, right: 10, bottom: 2 }}>
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.28} />
              <stop offset="100%" stopColor="var(--accent)" stopOpacity={0.01} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke="var(--hairline)" />
          <XAxis
            dataKey="day"
            tick={{ fontSize: 11, fill: "var(--text-tertiary)" }}
            tickFormatter={(d: string) => formatShortDateLabel(d)}
            axisLine={false}
            tickLine={false}
            dy={6}
            minTickGap={20}
          />
          <YAxis
            tick={{ fontSize: 11, fill: "var(--text-tertiary)" }}
            axisLine={false}
            tickLine={false}
            width={54}
            tickFormatter={(v: number) => formatCompactCurrency(v)}
          />
          <Tooltip
            cursor={{ stroke: "var(--accent)", strokeWidth: 1, strokeDasharray: "3 3" }}
            content={
              <ChartTooltip
                labelFormatter={(l) => formatShortDateLabel(l)}
                valueFormatter={(v) => `€${v.toLocaleString("en-IE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
              />
            }
          />
          <Area
            type="monotone"
            dataKey="total"
            name="Revenue"
            stroke="var(--accent)"
            strokeWidth={2.25}
            fill={`url(#${gradId})`}
            dot={data.length <= 2 ? { r: 4, fill: "var(--accent)", stroke: "var(--surface-1)", strokeWidth: 2 } : false}
            activeDot={{ r: 5, fill: "var(--accent)", stroke: "var(--surface-1)", strokeWidth: 2.5 }}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
