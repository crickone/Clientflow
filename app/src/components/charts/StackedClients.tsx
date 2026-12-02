"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Users } from "lucide-react";

import { ChartEmpty } from "./ChartEmpty";
import { ChartTooltip } from "./ChartTooltip";
import { formatCompactNumber } from "@/lib/charts/chartModel";

interface Bucket {
  month: string;
  newClients: number;
  returning: number;
}

export function StackedClients({ data }: { data: Bucket[] }) {
  if (data.length === 0) {
    return (
      <ChartEmpty
        height={260}
        title="No client visits in this period"
        body="New and returning clients show here once sessions are logged."
        icon={<Users size={18} />}
      />
    );
  }
  return (
    <div style={{ display: "grid", gap: 10 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 16, fontSize: 12, color: "var(--text-secondary)" }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <span style={{ width: 8, height: 8, borderRadius: "50%", background: "var(--accent)" }} />
          New
        </span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#34D399" }} />
          Returning
        </span>
      </div>
      <div style={{ width: "100%", height: 244, minWidth: 0 }}>
        <ResponsiveContainer width="99%" height="100%">
          <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 2 }} barCategoryGap="24%">
            <CartesianGrid vertical={false} stroke="var(--hairline)" />
            <XAxis
              dataKey="month"
              tick={{ fontSize: 11, fill: "var(--text-tertiary)" }}
              axisLine={false}
              tickLine={false}
              dy={6}
            />
            <YAxis
              tick={{ fontSize: 11, fill: "var(--text-tertiary)" }}
              axisLine={false}
              tickLine={false}
              width={40}
              tickFormatter={(v: number) => formatCompactNumber(v)}
            />
            <Tooltip
              cursor={{ fill: "var(--accent-soft)", radius: 8 }}
              content={<ChartTooltip />}
            />
            <Bar
              dataKey="returning"
              stackId="a"
              fill="#34D399"
              name="Returning"
              radius={[0, 0, 4, 4]}
              maxBarSize={40}
              isAnimationActive={false}
            />
            <Bar
              dataKey="newClients"
              stackId="a"
              fill="var(--accent)"
              name="New"
              radius={[6, 6, 0, 0]}
              maxBarSize={40}
              isAnimationActive={false}
            />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
