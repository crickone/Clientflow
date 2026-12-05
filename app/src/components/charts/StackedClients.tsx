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

import { ArchitecturalVerticalBar } from "./ArchitecturalBarShape";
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
          <span style={{ width: 8, height: 8, borderRadius: 2, background: "var(--accent)" }} />
          New
        </span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <span style={{ width: 8, height: 8, borderRadius: 2, background: "#34D399" }} />
          Returning
        </span>
      </div>
      <div style={{ width: "100%", height: 244, minWidth: 0 }}>
        <ResponsiveContainer width="99%" height="100%">
          <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 2 }} barCategoryGap="28%">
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
              cursor={{ fill: "color-mix(in srgb, var(--accent) 7%, transparent)", radius: 4 }}
              content={<ChartTooltip />}
            />
            <Bar
              dataKey="returning"
              stackId="a"
              fill="#34D399"
              name="Returning"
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
                    color="#34D399"
                  />
                );
              }}
            />
            <Bar
              dataKey="newClients"
              stackId="a"
              fill="var(--accent)"
              name="New"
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
                    color="var(--accent)"
                  />
                );
              }}
            />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
