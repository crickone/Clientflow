import { smoothSvgPath } from "@/lib/charts/chartModel";

/** A crisp, smooth monotone trend line for lift/progress list rows. */
export function Sparkline({ values, width = 68, height = 26 }: { values: number[]; width?: number; height?: number }) {
  if (values.length < 2) return <span style={{ width, height, display: "inline-block" }} />;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const coords = values.map((v, i) => ({
    x: (i / (values.length - 1)) * (width - 6) + 3,
    y: height - 3 - ((v - min) / span) * (height - 6),
  }));
  const line = smoothSvgPath(coords);
  const last = coords[coords.length - 1]!;
  const up = values[values.length - 1]! >= values[0]!;
  const stroke = up ? "var(--success)" : "var(--text-tertiary)";

  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden style={{ flexShrink: 0, overflow: "visible" }}>
      <path d={line} fill="none" stroke={stroke} strokeWidth={1.85} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={last.x} cy={last.y} r={2.6} fill={stroke} stroke="var(--surface-1)" strokeWidth={1.2} />
    </svg>
  );
}
