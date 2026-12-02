import { formatMetric, METRIC_BY_KEY, type MetricKey } from "@/lib/inbody/metrics";
import { smoothSvgPath } from "@/lib/charts/chartModel";

/**
 * One measurement over time as a smooth monotone SVG curve. Server-safe (no
 * hooks, no chart library) so staff profiles and the member app render it
 * identically. Points are spaced proportionally by timestamp.
 */
export function TrendChart({
  metric,
  label,
  unit,
  points,
  height = 128,
}: {
  /** An InBody measurement, or pass `label` + `unit` for anything else (a lift). */
  metric?: MetricKey;
  label?: string;
  unit?: string;
  points: { at: number; value: number }[];
  height?: number;
}) {
  const name = metric ? METRIC_BY_KEY[metric].label : label ?? "Value";
  const show = (v: number) =>
    metric ? formatMetric(metric, v) : `${Number(v.toFixed(1))}${unit ? ` ${unit}` : ""}`;
  const sorted = [...points].sort((a, b) => a.at - b.at);
  if (sorted.length === 0) return null;

  const W = 340;
  const H = height;
  const pad = { l: 8, r: 10, t: 16, b: 22 };
  const minV = Math.min(...sorted.map((p) => p.value));
  const maxV = Math.max(...sorted.map((p) => p.value));
  const span = maxV - minV || Math.max(1, Math.abs(maxV) * 0.05);
  const lo = minV - span * 0.16;
  const hi = maxV + span * 0.16;
  const t0 = sorted[0]!.at;
  const t1 = sorted[sorted.length - 1]!.at;
  const x = (t: number) => (t1 === t0 ? W / 2 : pad.l + ((t - t0) / (t1 - t0)) * (W - pad.l - pad.r));
  const y = (v: number) => pad.t + (1 - (v - lo) / (hi - lo)) * (H - pad.t - pad.b);

  const coords = sorted.map((p) => ({ x: x(p.at), y: y(p.value) }));
  const line = smoothSvgPath(coords);
  const area = `${line} L${x(t1).toFixed(2)},${H - pad.b} L${x(t0).toFixed(2)},${H - pad.b} Z`;
  const fmt = (t: number) =>
    new Date(t).toLocaleDateString("en-IE", { day: "numeric", month: "short", timeZone: "Europe/Dublin" });
  const last = sorted[sorted.length - 1]!;
  const midY = pad.t + (H - pad.t - pad.b) / 2;
  const gradId = `tc-${(metric ?? name).replace(/[^a-z0-9]/gi, "")}-${sorted.length}`;

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      width="100%"
      height={H}
      role="img"
      aria-label={`${name} over time, latest ${show(last.value)}`}
      style={{ display: "block", overflow: "visible" }}
    >
      <defs>
        <linearGradient id={gradId} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.28" />
          <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <line x1={pad.l} x2={W - pad.r} y1={pad.t} y2={pad.t} stroke="var(--hairline)" strokeDasharray="2 3" />
      <line x1={pad.l} x2={W - pad.r} y1={midY} y2={midY} stroke="var(--hairline)" strokeDasharray="2 3" />
      <line x1={pad.l} x2={W - pad.r} y1={H - pad.b} y2={H - pad.b} stroke="var(--hairline)" />

      {sorted.length > 1 && <path d={area} fill={`url(#${gradId})`} />}
      {sorted.length > 1 && (
        <path
          d={line}
          fill="none"
          stroke="var(--accent)"
          strokeWidth={2.25}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      )}
      {sorted.map((p) => {
        const cx = x(p.at);
        const cy = y(p.value);
        const isLast = p === last;
        return (
          <g key={p.at}>
            {isLast && <circle cx={cx} cy={cy} r={7.5} fill="var(--accent)" fillOpacity={0.18} />}
            <circle
              cx={cx}
              cy={cy}
              r={isLast ? 4 : 2.5}
              fill={isLast ? "var(--accent)" : "var(--surface-1)"}
              stroke="var(--accent)"
              strokeWidth={1.75}
            />
          </g>
        );
      })}
      <text x={pad.l} y={H - 5} fontSize="10" fill="var(--text-tertiary)">
        {fmt(t0)}
      </text>
      {sorted.length > 1 && (
        <text x={W - pad.r} y={H - 5} fontSize="10" fill="var(--text-tertiary)" textAnchor="end">
          {fmt(t1)}
        </text>
      )}
    </svg>
  );
}
