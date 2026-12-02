"use client";

import { useId } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { ChartTooltip } from "./ChartTooltip";
import { formatCompactCurrency, formatShortDateLabel } from "@/lib/charts/chartModel";

interface Props {
  data: { day: string; total: number }[];
  height?: number;
  /** Optional ISO day (e.g. Today) highlighted in full accent while sibling context bars sit softly muted. */
  highlightDay?: string;
}

export function RevenueBars({ data, height = 220, highlightDay }: Props) {
  const uid = useId().replace(/:/g, "");
  const gradId = `rev-bar-${uid}`;
  const mutedGradId = `rev-bar-muted-${uid}`;

  return (
    <div style={{ width: "100%", height, minWidth: 0 }}>
      <ResponsiveContainer width="99%" height="100%">
        <BarChart data={data} margin={{ top: 12, left: 0, right: 8, bottom: 2 }} barCategoryGap="24%">
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--accent)" stopOpacity={1} />
              <stop offset="100%" stopColor="var(--accent)" stopOpacity={0.68} />
            </linearGradient>
            <linearGradient id={mutedGradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.38} />
              <stop offset="100%" stopColor="var(--accent)" stopOpacity={0.18} />
            </linearGradient>
          </defs>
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
            tickFormatter={(v: number) => formatCompactCurrency(v)}
          />
          <Tooltip
            cursor={{ fill: "var(--accent-soft)", radius: 8 }}
            content={
              <ChartTooltip
                labelFormatter={(l) =>
                  highlightDay && l === highlightDay ? `${formatShortDateLabel(l)} (Selected)` : formatShortDateLabel(l)
                }
                valueFormatter={(v) =>
                  `€${v.toLocaleString("en-IE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                }
              />
            }
          />
          <Bar
            dataKey="total"
            name="Revenue"
            fill={`url(#${gradId})`}
            radius={[6, 6, 0, 0]}
            maxBarSize={42}
            isAnimationActive={false}
          >
            {highlightDay &&
              data.map((entry) => (
                <Cell
                  key={entry.day}
                  fill={entry.day === highlightDay ? `url(#${gradId})` : `url(#${mutedGradId})`}
                />
              ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
