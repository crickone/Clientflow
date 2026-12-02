"use client";

import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { ChartPie } from "lucide-react";

import { ChartEmpty } from "./ChartEmpty";
import { ChartTooltip } from "./ChartTooltip";
import { formatCompactNumber, seriesColor } from "@/lib/charts/chartModel";

interface Slice {
  name: string;
  sessions: number;
  colour: string;
}

export function TherapyDonut({ data, height = 240 }: { data: Slice[]; height?: number }) {
  const total = data.reduce((s, d) => s + d.sessions, 0);
  if (data.length === 0 || total === 0) {
    return (
      <ChartEmpty
        height={height}
        title="No sessions in this period"
        body="Completed sessions show here, split by what was booked."
        icon={<ChartPie size={18} />}
      />
    );
  }

  const ringSize = Math.min(180, height);
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 22, flexWrap: "wrap" }}>
      <div style={{ position: "relative", width: ringSize, height: ringSize, flexShrink: 0 }}>
        <ResponsiveContainer width="99%" height="100%">
          <PieChart>
            <Pie
              data={data}
              dataKey="sessions"
              nameKey="name"
              innerRadius="64%"
              outerRadius="92%"
              paddingAngle={3}
              cornerRadius={5}
              stroke="none"
              isAnimationActive={false}
            >
              {data.map((slice, i) => (
                <Cell key={slice.name} fill={slice.colour || seriesColor(i)} />
              ))}
            </Pie>
            <Tooltip
              content={
                <ChartTooltip
                  valueFormatter={(v) => `${v.toLocaleString("en-IE")} (${Math.round((v / total) * 100)}%)`}
                />
              }
            />
          </PieChart>
        </ResponsiveContainer>
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "grid",
            placeContent: "center",
            textAlign: "center",
            pointerEvents: "none",
          }}
        >
          <strong
            style={{
              fontSize: 22,
              fontWeight: 700,
              color: "var(--text-primary)",
              fontVariantNumeric: "tabular-nums",
              lineHeight: 1.1,
            }}
          >
            {formatCompactNumber(total)}
          </strong>
          <span
            style={{
              fontFamily: "var(--font-mono), monospace",
              fontSize: 10,
              letterSpacing: "0.08em",
              textTransform: "uppercase",
              color: "var(--text-tertiary)",
              marginTop: 2,
            }}
          >
            Sessions
          </span>
        </div>
      </div>

      <div style={{ display: "grid", gap: 8, flex: 1, minWidth: 160 }}>
        {data.map((slice, i) => {
          const pct = Math.round((slice.sessions / total) * 1000) / 10;
          return (
            <div key={slice.name} style={{ display: "flex", alignItems: "center", gap: 9, fontSize: 12.5 }}>
              <span
                style={{
                  width: 9,
                  height: 9,
                  borderRadius: "50%",
                  background: slice.colour || seriesColor(i),
                  flexShrink: 0,
                }}
              />
              <span
                style={{
                  color: "var(--text-secondary)",
                  flex: 1,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {slice.name}
              </span>
              <strong style={{ color: "var(--text-primary)", fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
                {slice.sessions.toLocaleString("en-IE")}
              </strong>
              <span
                style={{
                  color: "var(--text-tertiary)",
                  width: 42,
                  textAlign: "right",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {pct}%
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
