"use client";

import { useId, useState } from "react";

import { formatUnit, type ChartUnit, niceTicks, scale } from "@/lib/chart";

/**
 * Gains above baseline in Clinical Cobalt, losses below in muted danger/slate,
 * and a crisp ring dot for Net movement. Built for MRR waterfall clarity.
 */
export function BarChart({
  title,
  groups,
  height = 208,
  unit = "count",
  format: formatProp,
}: {
  title: string;
  groups: { label: string; up: number; down: number; net: number }[];
  height?: number;
  unit?: ChartUnit;
  format?: (v: number) => string;
}) {
  const uid = useId().replace(/:/g, "");
  const format = formatProp ?? ((v: number) => formatUnit(unit, v));
  const safe = (v: number) => (Number.isFinite(v) ? v : 0);
  groups = groups.map((g) => ({
    ...g,
    up: Math.max(0, safe(g.up)),
    down: Math.max(0, safe(g.down)),
    net: safe(g.net),
  }));
  const [hover, setHover] = useState<number | null>(null);
  const width = 600;
  const pad = { l: 54, r: 14, t: 14, b: 28 };
  const innerW = width - pad.l - pad.r;
  const innerH = height - pad.t - pad.b;
  const max = Math.max(0, ...groups.flatMap((g) => [g.up, g.down, Math.abs(g.net)]));
  if (max === 0) {
    return (
      <div className="chart chart--empty">
        <span className="chart-title">{title}</span>
        <span>No movement yet.</span>
      </div>
    );
  }
  const top = niceTicks(max, 2).slice(-1)[0];
  const half = innerH / 2;
  const y = scale(top, half);
  const slot = innerW / groups.length;
  const last = groups[groups.length - 1];
  const summary = `${title}: latest month ${last.label} gained ${format(last.up)}, lost ${format(last.down)}, net ${format(last.net)}`;
  const bar = Math.min(30, slot * 0.52);
  const mid = pad.t + half;

  return (
    <figure className="chart" aria-label={title}>
      <figcaption className="chart-title">{title}</figcaption>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={summary} onMouseLeave={() => setHover(null)}>
        <defs>
          <linearGradient id={`${uid}-up`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.98} />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity={0.65} />
          </linearGradient>
        </defs>
        {[-top, -top / 2, 0, top / 2, top].map((t) => (
          <g key={t}>
            <line
              x1={pad.l}
              x2={width - pad.r}
              y1={mid - y(t)}
              y2={mid - y(t)}
              className={t === 0 ? "chart-axis" : "chart-grid"}
            />
            <text x={pad.l - 8} y={mid - y(t) + 3.5} className="chart-tick" textAnchor="end">
              {format(t)}
            </text>
          </g>
        ))}
        {groups.map((g, i) => {
          const cx = pad.l + slot * i + slot / 2;
          const isHot = hover === i;
          return (
            <g key={g.label} onMouseEnter={() => setHover(i)}>
              <rect
                x={cx - slot / 2}
                y={pad.t}
                width={slot}
                height={innerH}
                fill={isHot ? "var(--accent-soft)" : "transparent"}
                rx={6}
              />
              {g.up > 0 && (
                <rect x={cx - bar / 2} y={mid - y(g.up)} width={bar} height={y(g.up)} fill={`url(#${uid}-up)`} rx={4} />
              )}
              {g.down > 0 && (
                <rect
                  x={cx - bar / 2}
                  y={mid}
                  width={bar}
                  height={y(g.down)}
                  fill="var(--danger)"
                  fillOpacity={0.48}
                  rx={4}
                />
              )}
              <circle
                cx={cx}
                cy={mid - y(g.net)}
                r={isHot ? 4.5 : 3.25}
                fill="var(--text-primary)"
                stroke="var(--surface-1)"
                strokeWidth={1.5}
              />
              <text x={cx} y={height - 8} className="chart-tick" textAnchor="middle">
                {g.label}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="chart-legend">
        <span className="is-accent">
          <i aria-hidden /> Gained{hover !== null && <strong> {format(groups[hover].up)}</strong>}
        </span>
        <span className="is-danger">
          <i aria-hidden /> Lost{hover !== null && <strong> {format(groups[hover].down)}</strong>}
        </span>
        <span className="is-dot">
          <i aria-hidden /> Net{hover !== null && <strong> {format(groups[hover].net)}</strong>}
        </span>
        {hover !== null && <span className="chart-hover-label">{groups[hover].label}</span>}
      </div>
    </figure>
  );
}
