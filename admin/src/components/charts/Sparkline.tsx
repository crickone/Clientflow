import { useId } from "react";

/**
 * Clean Cobalt-accented sparkline for Admin Console KPI cards with soft area
 * gradient and glowing present-moment endpoint marker.
 */
export function Sparkline({
  values,
  width = 132,
  height = 36,
  stroke,
}: {
  values: number[];
  width?: number;
  height?: number;
  stroke?: string;
}) {
  const uid = useId().replace(/:/g, "");
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (max === min) return null;

  const pad = 4;
  const w = width - pad * 2;
  const h = height - pad * 2;
  const step = w / (values.length - 1);
  const y = (v: number) => pad + h - ((v - min) / (max - min)) * h;
  const d = values.map((v, i) => `${i === 0 ? "M" : "L"}${(pad + i * step).toFixed(1)} ${y(v).toFixed(1)}`).join(" ");
  const lastX = pad + (values.length - 1) * step;
  const lastY = y(values[values.length - 1]!);
  const area = `${d} L${lastX.toFixed(1)} ${height} L${pad} ${height} Z`;

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden
      style={{ display: "block", overflow: "visible" }}
    >
      <defs>
        <linearGradient id={`${uid}-area`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.28} />
          <stop offset="100%" stopColor="var(--accent)" stopOpacity={0} />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${uid}-area)`} />
      <path
        d={d}
        fill="none"
        stroke={stroke ?? "var(--accent)"}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx={lastX} cy={lastY} r={5} fill="var(--accent)" fillOpacity={0.22} />
      <circle cx={lastX} cy={lastY} r={2.6} fill="var(--accent)" stroke="var(--surface-1)" strokeWidth={1.2} />
    </svg>
  );
}
