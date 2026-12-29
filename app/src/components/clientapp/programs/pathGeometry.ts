// app/src/components/clientapp/programs/pathGeometry.ts
/**
 * Pure geometry behind the program lift chart: plots ONLY actual logged
 * progression as a smooth monotone curve, with one flat horizontal target line
 * (no stepped stairs and no jagged simulated week-by-week projections).
 */
import type { LiftChart } from "@/lib/programs/progressData";
import { smoothSvgPath } from "@/lib/charts/chartModel";

// Fixed viewBox padding with room for labels above the peak and week labels below the axis.
export const PAD = { top: 24, right: 10, bottom: 30, left: 10 };

export interface PlottedPoint {
  week: number;
  kg: number;
  x: number;
  y: number;
}

export interface SmoothPathGeometry {
  points: PlottedPoint[];
  /** Smooth monotone SVG path through actual points only (empty when fewer than 2 points). */
  curvePath: string;
  /** Closed area path under `curvePath` down to `axisY` (empty when fewer than 2 points). */
  areaPath: string;
  /** Flat horizontal target weight for the end of the block, if available. */
  targetKg: number | null;
  /** Exact Y pixel for the single flat target line, or null when no target exists. */
  targetY: number | null;
  axisY: number;
  yMin: number;
  yMax: number;
}

const r1 = (v: number) => Math.round(v * 10) / 10;

function resolveTargetKg(chart: LiftChart): number | null {
  if (typeof chart.endKg === "number" && Number.isFinite(chart.endKg)) return chart.endKg;
  const lastPlanned = chart.planned.at(-1)?.kg;
  return typeof lastPlanned === "number" && Number.isFinite(lastPlanned) ? lastPlanned : null;
}

/** Scales across actual points plus the single end-of-block target (never skewed by simulated intermediate dips). */
export function chartScale(chart: LiftChart, totalWeeks: number, w: number, h: number, firstWeek = 1) {
  const targetKg = resolveTargetKg(chart);
  const kgs = [
    ...chart.soFar.map((p) => p.kg),
    ...(targetKg !== null ? [targetKg] : []),
  ];
  const lo = kgs.length ? Math.min(...kgs) : 0;
  const hi = kgs.length ? Math.max(...kgs) : 0;
  const pad = Math.max((hi - lo) * 0.18, Math.abs(hi) * 0.025, 1.5);
  const yMin = lo - pad;
  const yMax = hi + pad;
  const first = Math.max(firstWeek, 1);
  const last = Math.max(totalWeeks, first);
  const span = Math.max(last - first, 1);
  const x = (week: number) => PAD.left + ((Math.min(Math.max(week, first), last) - first) / span) * (w - PAD.left - PAD.right);
  const y = (kg: number) => PAD.top + (1 - (kg - yMin) / (yMax - yMin)) * (h - PAD.top - PAD.bottom);
  return { x, y, yMin, yMax, targetKg };
}

/** Pure smooth actual-only geometry + flat target coordinate for PathChart. */
export function smoothPathGeometry(
  chart: LiftChart,
  totalWeeks: number,
  w: number,
  h: number,
  firstWeek = 1,
): SmoothPathGeometry {
  const s = chartScale(chart, totalWeeks, w, h, firstWeek);
  const axisY = h - 18;
  const ordered = [...chart.soFar].sort((a, b) => a.week - b.week);
  const points: PlottedPoint[] = ordered.map((p) => ({
    week: p.week,
    kg: p.kg,
    x: r1(s.x(p.week)),
    y: r1(s.y(p.kg)),
  }));
  const curvePath = points.length >= 2 ? smoothSvgPath(points.map((p) => ({ x: p.x, y: p.y }))) : "";
  const areaPath =
    points.length >= 2
      ? `${curvePath} L${points[points.length - 1]!.x},${axisY} L${points[0]!.x},${axisY} Z`
      : "";
  const targetY = s.targetKg !== null ? r1(s.y(s.targetKg)) : null;

  return {
    points,
    curvePath,
    areaPath,
    targetKg: s.targetKg,
    targetY,
    axisY,
    yMin: s.yMin,
    yMax: s.yMax,
  };
}

/** Backwards-compatible helper returning actual polyline points and a flat 2-point target line. */
export function pathGeometry(chart: LiftChart, totalWeeks: number, w: number, h: number, firstWeek = 1): { soFar: string; planned: string; yMin: number; yMax: number } {
  const g = smoothPathGeometry(chart, totalWeeks, w, h, firstWeek);
  const soFar = g.points.map((p) => `${p.x},${p.y}`).join(" ");
  const planned = g.targetY !== null ? `${PAD.left},${g.targetY} ${w - PAD.right},${g.targetY}` : "";
  return { soFar, planned, yMin: g.yMin, yMax: g.yMax };
}
