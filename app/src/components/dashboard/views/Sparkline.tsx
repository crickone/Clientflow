import { useId } from "react";

import { smoothSvgPath } from "@/lib/charts/chartModel";

/**
 * Smooth monotone cubic sparkline under KPI tiles with subtle area gradient
 * and a highlighted latest-value marker dot.
 */
export function Sparkline({ points, height = 38 }: { points: number[]; height?: number }) {
  const gradId = `spk-${useId().replace(/:/g, "")}`;
  if (points.length < 2) return null;
  const max = Math.max(...points);
  const min = Math.min(...points);
  const span = max - min || 1;
  const w = 120;
  const padY = 4;
  const padX = 2;
  const xy = points.map((p, i) => {
    const x = padX + (i / (points.length - 1)) * (w - padX * 2);
    const y = max === min ? height - padY : padY + (1 - (p - min) / span) * (height - padY * 2);
    return { x, y };
  });
  const line = smoothSvgPath(xy);
  const first = xy[0]!;
  const last = xy[xy.length - 1]!;
  const area = `${line} L${last.x.toFixed(2)},${height} L${first.x.toFixed(2)},${height} Z`;
  const flat = max === 0;

  return (
    <svg
      className="spark"
      viewBox={`0 0 ${w} ${height}`}
      preserveAspectRatio="none"
      width="100%"
      height={height}
      aria-hidden
      style={{ display: "block", marginTop: 14, overflow: "visible" }}
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.28} />
          <stop offset="100%" stopColor="var(--accent)" stopOpacity={0} />
        </linearGradient>
      </defs>
      {!flat && <path d={area} fill={`url(#${gradId})`} />}
      <path
        d={line}
        pathLength={1}
        className={flat ? "spark-line spark-line--flat" : "spark-line"}
        vectorEffect="non-scaling-stroke"
      />
      {!flat && (
        <circle
          cx={last.x}
          cy={last.y}
          r={2.5}
          fill="var(--accent)"
          stroke="var(--surface-1)"
          strokeWidth={1.2}
          vectorEffect="non-scaling-stroke"
        />
      )}
    </svg>
  );
}
