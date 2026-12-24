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
import { useTheme } from "./ThemeProvider";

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
  const { theme } = useTheme();
  const isDark = theme === "dark";

  const inkStroke = isDark ? "#F7F7F5" : "#0C0D0F";
  const signalStroke = isDark ? "#EE4233" : "#D92B1C";
  const pineStroke = isDark ? "#4ADE9E" : "#155E42";
  const gridColor = isDark ? "#2B2D31" : "#D8D8D2";
  const axisColor = isDark ? "#8E9095" : "#63656B";
  const tooltipBg = isDark ? "#0C0D0F" : "#FFFFFF";
  const tooltipBorder = isDark ? "#F7F7F5" : "#0C0D0F";

  if (data.length === 0) {
    return (
      <div
        className="flex items-center justify-center font-mono text-xs uppercase tracking-wider text-[var(--text-tertiary)] border border-dashed border-[var(--hairline-strong)]"
        style={{ height }}
      >
        Run at least one rank check to populate trajectory telemetry.
      </div>
    );
  }

  const organicKey = singleKeyword ? "organicRank" : "avgOrganicRank";
  const mapsKey = singleKeyword ? "mapsRank" : "avgMapsRank";

  const tooltipStyle = {
    backgroundColor: tooltipBg,
    border: `2px solid ${tooltipBorder}`,
    borderRadius: "0px",
    fontSize: "12px",
    fontFamily: "var(--font-mono), IBM Plex Mono, monospace",
    color: inkStroke,
  };

  return (
    <div style={{ width: "100%", height }}>
      <ResponsiveContainer width="100%" height="100%">
        {mode === "ranks" ? (
          <LineChart
            data={data}
            margin={{ top: 10, right: 16, bottom: 4, left: 0 }}
          >
            <CartesianGrid stroke={gridColor} strokeDasharray="2 2" vertical={false} />
            <XAxis
              dataKey="date"
              stroke={axisColor}
              fontSize={11}
              fontFamily="var(--font-mono), monospace"
              tickLine={false}
              axisLine={{ stroke: gridColor }}
            />
            <YAxis
              reversed
              domain={[1, "auto"]}
              allowDecimals={false}
              stroke={axisColor}
              fontSize={11}
              fontFamily="var(--font-mono), monospace"
              tickLine={false}
              axisLine={{ stroke: gridColor }}
              tickFormatter={(v) => `#${v}`}
              width={42}
            />
            <Tooltip
              contentStyle={tooltipStyle}
              formatter={(value, name) => [
                value !== null && value !== undefined ? `#${value}` : "NOT RANKED",
                String(name),
              ]}
            />
            <Legend
              wrapperStyle={{
                fontSize: "11px",
                fontFamily: "var(--font-mono), monospace",
                textTransform: "uppercase",
                paddingTop: "10px",
              }}
            />
            <Line
              type="linear"
              dataKey={organicKey}
              name={singleKeyword ? "Organic Rank" : "Avg Organic Rank"}
              stroke={inkStroke}
              strokeWidth={2.25}
              dot={{ r: 3.5, fill: inkStroke, strokeWidth: 0 }}
              activeDot={{ r: 5 }}
              connectNulls
            />
            <Line
              type="linear"
              dataKey={mapsKey}
              name={singleKeyword ? "Google Maps Rank" : "Avg Maps Rank"}
              stroke={signalStroke}
              strokeWidth={2.25}
              dot={{ r: 3.5, fill: signalStroke, strokeWidth: 0 }}
              activeDot={{ r: 5 }}
              connectNulls
            />
          </LineChart>
        ) : (
          <LineChart
            data={data}
            margin={{ top: 10, right: 16, bottom: 4, left: 0 }}
          >
            <CartesianGrid stroke={gridColor} strokeDasharray="2 2" vertical={false} />
            <XAxis
              dataKey="date"
              stroke={axisColor}
              fontSize={11}
              fontFamily="var(--font-mono), monospace"
              tickLine={false}
              axisLine={{ stroke: gridColor }}
            />
            <YAxis
              allowDecimals={false}
              stroke={axisColor}
              fontSize={11}
              fontFamily="var(--font-mono), monospace"
              tickLine={false}
              axisLine={{ stroke: gridColor }}
              width={36}
            />
            <Tooltip contentStyle={tooltipStyle} />
            <Legend
              wrapperStyle={{
                fontSize: "11px",
                fontFamily: "var(--font-mono), monospace",
                textTransform: "uppercase",
                paddingTop: "10px",
              }}
            />
            <Line
              type="linear"
              dataKey="localPackTop3"
              name="Local 3-Pack Hits"
              stroke={signalStroke}
              strokeWidth={2.25}
              dot={{ r: 3, fill: signalStroke, strokeWidth: 0 }}
            />
            <Line
              type="linear"
              dataKey="organicTop3"
              name="Organic Top 3"
              stroke={pineStroke}
              strokeWidth={2.25}
              dot={{ r: 3, fill: pineStroke, strokeWidth: 0 }}
            />
            <Line
              type="linear"
              dataKey="organicTop10"
              name="Organic Top 10"
              stroke={inkStroke}
              strokeWidth={2.25}
              dot={{ r: 3, fill: inkStroke, strokeWidth: 0 }}
            />
          </LineChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}
