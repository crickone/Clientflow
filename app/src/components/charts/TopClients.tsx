"use client";

import { useId } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Trophy } from "lucide-react";

import { ChartEmpty } from "./ChartEmpty";
import { ChartTooltip } from "./ChartTooltip";
import { formatCompactCurrency } from "@/lib/charts/chartModel";

interface Row {
  name: string;
  total: number;
}

export function TopClients({ data }: { data: Row[] }) {
  const gradId = `top-cli-${useId().replace(/:/g, "")}`;

  if (data.length === 0) {
    return (
      <ChartEmpty
        height={260}
        title="No spending in this period"
        body="Your top-spending clients show here once payments are recorded."
        icon={<Trophy size={18} />}
      />
    );
  }
  return (
    <div style={{ width: "100%", height: Math.max(260, data.length * 32), minWidth: 0 }}>
      <ResponsiveContainer width="99%" height="100%">
        <BarChart layout="vertical" data={data} margin={{ top: 6, right: 16, left: 0, bottom: 2 }}>
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.75} />
              <stop offset="100%" stopColor="var(--accent)" stopOpacity={1} />
            </linearGradient>
          </defs>
          <CartesianGrid horizontal={false} stroke="var(--hairline)" />
          <XAxis
            type="number"
            tick={{ fontSize: 11, fill: "var(--text-tertiary)" }}
            axisLine={false}
            tickLine={false}
            tickFormatter={(v: number) => formatCompactCurrency(v)}
          />
          <YAxis
            type="category"
            dataKey="name"
            tick={{ fontSize: 12, fill: "var(--text-secondary)" }}
            width={140}
            axisLine={false}
            tickLine={false}
          />
          <Tooltip
            cursor={{ fill: "var(--accent-soft)", radius: 6 }}
            content={
              <ChartTooltip
                valueFormatter={(v) => `€${v.toLocaleString("en-IE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
              />
            }
          />
          <Bar
            dataKey="total"
            name="Spend"
            fill={`url(#${gradId})`}
            background={{ fill: "var(--surface-2)", radius: 6 }}
            radius={[0, 6, 6, 0]}
            barSize={12}
            isAnimationActive={false}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
