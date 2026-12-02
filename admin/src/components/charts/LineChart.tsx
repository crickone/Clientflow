"use client";

import { useId, useState } from "react";

import { formatUnit, type ChartUnit, niceRange, scaleDomain } from "@/lib/chart";

/**
 * Inline SVG area/line chart for the Admin Console on the unified Obsidian +
 * Clinical Cobalt visual language. One primary Cobalt series with soft area
 * wash, secondary series in muted slate, crisp hover cursor & glowing dot.
 */
export function LineChart({
  title,
  series,
  labels,
  height = 192,
  unit = "count",
  format: formatProp,
}: {
  title: string;
  series: { label: string; values: number[]; accent?: boolean }[];
  labels: string[];
  height?: number;
  unit?: ChartUnit;
  format?: (v: number) => string;
}) {
  const format = formatProp ?? ((v: number) => formatUnit(unit, v));
  const id = useId().replace(/:/g, "");
  const [hover, setHover] = useState<number | null>(null);
  const width = 600;
  const pad = { l: 48, r: 14, t: 14, b: 28 };
  const innerW = width - pad.l - pad.r;
  const innerH = height - pad.t - pad.b;
  const all = series.flatMap((s) => s.values).filter((v) => Number.isFinite(v));
  if (all.every((v) => v === 0)) {
    return (
      <div className="chart chart--empty">
        <span className="chart-title">{title}</span>
        <span>No movement yet.</span>
      </div>
    );
  }
  const ticks = niceRange(Math.min(0, ...all), Math.max(0, ...all));
  const bottom = ticks[0];
  const top = ticks[ticks.length - 1];
  const sy = scaleDomain(bottom, top, innerH);
  const y = (v: number) => sy(Number.isFinite(v) ? v : 0);
  const crossesZero = bottom < 0 && top > 0;
  const x = (i: number) => (labels.length <= 1 ? innerW / 2 : (i / (labels.length - 1)) * innerW);
  const path = (vals: number[]) =>
    vals.map((v, i) => `${i === 0 ? "M" : "L"}${(pad.l + x(i)).toFixed(1)},${(pad.t + innerH - y(v)).toFixed(1)}`).join(" ");
  const areaPath = (vals: number[]) => {
    if (vals.length < 2) return "";
    const baseline = pad.t + innerH - y(Math.max(bottom, 0));
    return `${path(vals)} L${(pad.l + x(vals.length - 1)).toFixed(1)},${baseline.toFixed(1)} L${(pad.l + x(0)).toFixed(1)},${baseline.toFixed(1)} Z`;
  };
  const slotW = innerW / Math.max(1, labels.length);
  const summary =
    `${title}: ` +
    series.map((s) => `latest ${s.label} ${format(s.values[s.values.length - 1] ?? 0)}`).join(", ");

  return (
    <figure className="chart" aria-label={title}>
      <figcaption className="chart-title">{title}</figcaption>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={summary} onMouseLeave={() => setHover(null)}>
        <defs>
          <linearGradient id={`${id}-fill`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.26} />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity={0} />
          </linearGradient>
        </defs>
        {ticks.map((t) => (
          <g key={t}>
            <line
              x1={pad.l}
              x2={width - pad.r}
              y1={pad.t + innerH - y(t)}
              y2={pad.t + innerH - y(t)}
              className={t === 0 && crossesZero ? "chart-axis" : "chart-grid"}
            />
            <text x={pad.l - 8} y={pad.t + innerH - y(t) + 3.5} className="chart-tick" textAnchor="end">
              {format(t)}
            </text>
          </g>
        ))}
        {labels.map(
          (l, i) =>
            (i % Math.ceil(labels.length / 6) === 0 || i === labels.length - 1) && (
              <text key={l + i} x={pad.l + x(i)} y={height - 8} className="chart-tick" textAnchor="middle">
                {l}
              </text>
            ),
        )}
        {series.map(
          (s) =>
            s.accent &&
            s.values.length > 1 && <path key={`${s.label}-area`} d={areaPath(s.values)} fill={`url(#${id}-fill)`} />,
        )}
        {series.map((s) => (
          <path
            key={s.label}
            d={path(s.values)}
            fill="none"
            stroke={s.accent ? "var(--accent)" : "var(--text-tertiary)"}
            strokeOpacity={s.accent ? 1 : 0.65}
            strokeWidth={s.accent ? 2.25 : 1.5}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ))}
        {series.map(
          (s) =>
            s.values.length === 1 && (
              <circle
                key={`${s.label}-dot`}
                cx={pad.l + x(0)}
                cy={pad.t + innerH - y(s.values[0])}
                r={4}
                fill={s.accent ? "var(--accent)" : "var(--text-secondary)"}
              />
            ),
        )}
        {labels.map((_, i) => (
          <rect
            key={i}
            x={Math.max(pad.l, Math.min(pad.l + x(i) - slotW / 2, width - pad.r - slotW))}
            y={pad.t}
            width={slotW}
            height={innerH}
            fill="transparent"
            onMouseEnter={() => setHover(i)}
          />
        ))}
        {hover !== null && (
          <g>
            <line
              x1={pad.l + x(hover)}
              x2={pad.l + x(hover)}
              y1={pad.t}
              y2={pad.t + innerH}
              className="chart-cursor"
            />
            {series.map((s) => (
              <g key={s.label}>
                {s.accent && (
                  <circle
                    cx={pad.l + x(hover)}
                    cy={pad.t + innerH - y(s.values[hover] ?? 0)}
                    r={7}
                    fill="var(--accent)"
                    fillOpacity={0.22}
                  />
                )}
                <circle
                  cx={pad.l + x(hover)}
                  cy={pad.t + innerH - y(s.values[hover] ?? 0)}
                  r={3.5}
                  fill={s.accent ? "var(--accent)" : "var(--text-secondary)"}
                  stroke="var(--surface-1)"
                  strokeWidth={1.5}
                />
              </g>
            ))}
          </g>
        )}
      </svg>
      <div className="chart-legend">
        {series.map((s) => (
          <span key={s.label} className={s.accent ? "is-accent" : undefined}>
            <i aria-hidden /> {s.label}
            {hover !== null && <strong> {format(s.values[hover] ?? 0)}</strong>}
          </span>
        ))}
        {hover !== null && <span className="chart-hover-label">{labels[hover]}</span>}
      </div>
    </figure>
  );
}
