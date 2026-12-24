"use client";

import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { TrendPoint } from "@/lib/tracker/analytics";

interface TrendChartProps {
  data: TrendPoint[];
  mode?: "ranks" | "visibility";
  singleKeyword?: boolean;
  height?: number;
}

export function TrendChart({
  data,
  mode = "ranks",
  singleKeyword = false,
  height = 290,
}: TrendChartProps) {
  if (data.length === 0) {
    return (
      <div
        className="flex items-center justify-center text-sm text-[var(--text-tertiary)] border border-dashed border-[var(--hairline-strong)] rounded-xl"
        style={{ height }}
      >
        Run at least one rank check to build trend history.
      </div>
    );
  }

  const organicKey = singleKeyword ? "organicRank" : "avgOrganicRank";
  const mapsKey = singleKeyword ? "mapsRank" : "avgMapsRank";

  return (
    <div style={{ width: "100%", height }}>
      <ResponsiveContainer width="100%" height="100%">
        {mode === "ranks" ? (
          <LineChart
            data={data}
            margin={{ top: 10, right: 16, bottom: 4, left: 0 }}
          >
            <CartesianGrid
              stroke="rgba(255,255,255,0.06)"
              strokeDasharray="3 3"
              vertical={false}
            />
            <XAxis
              dataKey="date"
              stroke="#767680"
              fontSize={11}
              tickLine={false}
              axisLine={{ stroke: "rgba(255,255,255,0.08)" }}
            />
            <YAxis
              reversed
              domain={[1, "auto"]}
              allowDecimals={false}
              stroke="#767680"
              fontSize={11}
              tickLine={false}
              axisLine={false}
              tickFormatter={(v) => `#${v}`}
              width={40}
            />
            <Tooltip
              contentStyle={{
                backgroundColor: "#111113",
                border: "1px solid rgba(255,255,255,0.16)",
                borderRadius: "10px",
                fontSize: "12px",
                color: "#F7F7F8",
              }}
              formatter={(value, name) => [
                value !== null && value !== undefined ? `#${value}` : "Not ranked",
                String(name),
              ]}
            />
            <Legend wrapperStyle={{ fontSize: "12px", paddingTop: "8px" }} />
            <Line
              type="monotone"
              dataKey={organicKey}
              name={singleKeyword ? "Organic Rank" : "Avg Organic Rank"}
              stroke="#5B95FF"
              strokeWidth={2.2}
              dot={{ r: 3.5, fill: "#5B95FF" }}
              activeDot={{ r: 5 }}
              connectNulls
            />
            <Line
              type="monotone"
              dataKey={mapsKey}
              name={singleKeyword ? "Google Maps Rank" : "Avg Maps Rank"}
              stroke="#3FB950"
              strokeWidth={2.2}
              dot={{ r: 3.5, fill: "#3FB950" }}
              activeDot={{ r: 5 }}
              connectNulls
            />
          </LineChart>
        ) : (
          <LineChart
            data={data}
            margin={{ top: 10, right: 16, bottom: 4, left: 0 }}
          >
            <CartesianGrid
              stroke="rgba(255,255,255,0.06)"
              strokeDasharray="3 3"
              vertical={false}
            />
            <XAxis
              dataKey="date"
              stroke="#767680"
              fontSize={11}
              tickLine={false}
              axisLine={{ stroke: "rgba(255,255,255,0.08)" }}
            />
            <YAxis
              allowDecimals={false}
              stroke="#767680"
              fontSize={11}
              tickLine={false}
              axisLine={false}
              width={36}
            />
            <Tooltip
              contentStyle={{
                backgroundColor: "#111113",
                border: "1px solid rgba(255,255,255,0.16)",
                borderRadius: "10px",
                fontSize: "12px",
                color: "#F7F7F8",
              }}
            />
            <Legend wrapperStyle={{ fontSize: "12px", paddingTop: "8px" }} />
            <Line
              type="monotone"
              dataKey="localPackTop3"
              name="Local 3-Pack Hits"
              stroke="#3FB950"
              strokeWidth={2.2}
              dot={{ r: 3 }}
            />
            <Line
              type="monotone"
              dataKey="organicTop3"
              name="Organic Top 3"
              stroke="#E5B449"
              strokeWidth={2}
              dot={{ r: 3 }}
            />
            <Line
              type="monotone"
              dataKey="organicTop10"
              name="Organic Top 10"
              stroke="#5B95FF"
              strokeWidth={2.2}
              dot={{ r: 3 }}
            />
          </LineChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}
