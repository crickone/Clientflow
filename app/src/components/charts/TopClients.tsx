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
import { Trophy } from "lucide-react";

import { ArchitecturalHorizontalBar } from "./ArchitecturalBarShape";
import { ChartEmpty } from "./ChartEmpty";
import { ChartTooltip } from "./ChartTooltip";
import { formatCompactCurrency } from "@/lib/charts/chartModel";

interface Row {
  name: string;
  total: number;
}

export function TopClients({ data }: { data: Row[] }) {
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
  const maxVal = Math.max(...data.map((r) => r.total), 0);

  return (
    <div style={{ width: "100%", height: Math.max(260, data.length * 32), minWidth: 0 }}>
      <ResponsiveContainer width="99%" height="100%">
        <BarChart layout="vertical" data={data} margin={{ top: 6, right: 16, left: 0, bottom: 2 }}>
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
            cursor={{ fill: "color-mix(in srgb, var(--accent) 7%, transparent)", radius: 4 }}
            content={
              <ChartTooltip
                valueFormatter={(v) => `€${v.toLocaleString("en-IE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
              />
            }
          />
          <Bar
            dataKey="total"
            name="Spend"
            fill="var(--accent)"
            background={{ fill: "var(--surface-2)", radius: 3 }}
            barSize={14}
            isAnimationActive={false}
            shape={(props: unknown) => {
              const p = props as {
                x?: number;
                y?: number;
                width?: number;
                height?: number;
                payload?: { total?: number };
              };
              const isLead = maxVal > 0 && p.payload?.total === maxVal;
              return (
                <ArchitecturalHorizontalBar
                  x={p.x}
                  y={p.y}
                  width={p.width}
                  height={p.height}
                  color="var(--accent)"
                  muted={!isLead}
                />
              );
            }}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
