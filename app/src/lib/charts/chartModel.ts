/**
 * Pure chart design tokens, number formatters, perceptual bar scaling, and
 * monotone-safe SVG curve geometry shared across dashboard, reports, member
 * progress, and body-scan visualizations.
 */

/** Clinical Cobalt-anchored multi-series palette legible in Obsidian dark & Daylight light. */
export const CHART_PALETTE: readonly string[] = [
  "var(--accent)",
  "#34D399",
  "#A78BFA",
  "#F59E0B",
  "#38BDF8",
  "#F472B6",
];

export function seriesColor(index: number, explicit?: string): string {
  if (explicit) return explicit;
  return CHART_PALETTE[index % CHART_PALETTE.length]!;
}

/** Compact number ticks (`0`, `420`, `1.2k`, `18k`, `1.4M`). */
export function formatCompactNumber(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  if (abs >= 1_000_000) {
    const n = abs / 1_000_000;
    return `${sign}${n >= 10 ? Math.round(n) : Math.round(n * 10) / 10}M`;
  }
  if (abs >= 1_000) {
    const n = abs / 1_000;
    return `${sign}${n >= 100 ? Math.round(n) : Math.round(n * 10) / 10}k`;
  }
  return `${sign}${Number.isInteger(abs) ? abs : Number(abs.toFixed(1))}`;
}

/** Compact currency ticks (`€0`, `€272`, `€1.4k`). */
export function formatCompactCurrency(value: number, symbol = "€"): string {
  if (!Number.isFinite(value)) return `${symbol}0`;
  const sign = value < 0 ? "-" : "";
  return `${sign}${symbol}${formatCompactNumber(Math.abs(value))}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Format YYYY-MM-DD into a crisp axis/tooltip label like "2 Dec". Pass non-ISO labels through unchanged. */
export function formatShortDateLabel(raw: string): string {
  const m = String(raw ?? "").trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(raw ?? "");
  const monthIdx = Number(m[2]) - 1;
  const day = Number(m[3]);
  if (monthIdx < 0 || monthIdx > 11) return String(raw ?? "");
  return `${day} ${MONTHS[monthIdx]}`;
}

/**
 * Compute horizontal bar widths (0..100%) for ranked lists such as Pipeline Snapshot.
 *
 * Uses strict linear scaling when values are reasonably balanced, and smoothly
 * engages square-root perceptual scaling when a single outlier bucket dominates
 * (`max / medianNonZero > 12`, e.g. 1,678 long-term nurture leads alongside
 * 4 booked consults) so smaller active stages remain legible without reversing
 * visual rank order. Non-zero values always get at least `minVisiblePct` (4%).
 */
export function computeBarWidths(
  values: readonly number[],
  opts?: { minVisiblePct?: number; forceLinear?: boolean },
): { widths: number[]; scaledPerceptually: boolean } {
  const minPct = opts?.minVisiblePct ?? 4;
  const safe = values.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
  const nonZero = safe.filter((v) => v > 0).sort((a, b) => a - b);
  if (nonZero.length === 0) {
    return { widths: safe.map(() => 0), scaledPerceptually: false };
  }
  const max = nonZero[nonZero.length - 1]!;
  const median = nonZero[Math.floor(nonZero.length / 2)]!;
  const skewed = !opts?.forceLinear && nonZero.length >= 3 && max / median > 12;

  const widths = safe.map((v) => {
    if (v <= 0) return 0;
    const rawPct = skewed ? (Math.sqrt(v) / Math.sqrt(max)) * 100 : (v / max) * 100;
    return Math.min(100, Math.max(minPct, Math.round(rawPct * 10) / 10));
  });

  return { widths, scaledPerceptually: skewed };
}

export interface Point2D {
  x: number;
  y: number;
}

/**
 * Monotone-clamped cubic Bezier SVG path through ordered 2D points.
 * Smooths jagged line segments while guaranteeing zero overshoot past local
 * peaks or below the chart baseline.
 */
export function smoothSvgPath(points: readonly Point2D[]): string {
  if (points.length === 0) return "";
  if (points.length === 1) return `M${points[0]!.x.toFixed(2)},${points[0]!.y.toFixed(2)}`;
  if (points.length === 2) {
    return `M${points[0]!.x.toFixed(2)},${points[0]!.y.toFixed(2)} L${points[1]!.x.toFixed(2)},${points[1]!.y.toFixed(2)}`;
  }

  const n = points.length;
  // Secant slopes between consecutive points
  const dx: number[] = [];
  const dy: number[] = [];
  const slope: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const dxi = points[i + 1]!.x - points[i]!.x;
    const dyi = points[i + 1]!.y - points[i]!.y;
    dx.push(dxi);
    dy.push(dyi);
    slope.push(dxi === 0 ? 0 : dyi / dxi);
  }

  // Fritsch-Carlson tangents (monotone cubic interpolation)
  const m: number[] = new Array(n).fill(0);
  m[0] = slope[0]!;
  m[n - 1] = slope[n - 2]!;
  for (let i = 1; i < n - 1; i++) {
    const sPrev = slope[i - 1]!;
    const sNext = slope[i]!;
    if (sPrev * sNext <= 0) {
      m[i] = 0;
    } else {
      m[i] = (sPrev + sNext) / 2;
    }
  }
  for (let i = 0; i < n - 1; i++) {
    const s = slope[i]!;
    if (s === 0) {
      m[i] = 0;
      m[i + 1] = 0;
    } else {
      const a = m[i]! / s;
      const b = m[i + 1]! / s;
      const h = Math.hypot(a, b);
      if (h > 3) {
        const t = 3 / h;
        m[i] = t * a * s;
        m[i + 1] = t * b * s;
      }
    }
  }

  let d = `M${points[0]!.x.toFixed(2)},${points[0]!.y.toFixed(2)}`;
  for (let i = 0; i < n - 1; i++) {
    const p0 = points[i]!;
    const p1 = points[i + 1]!;
    const step = dx[i]! / 3;
    const cp1x = p0.x + step;
    const cp1y = p0.y + m[i]! * step;
    const cp2x = p1.x - step;
    const cp2y = p1.y - m[i + 1]! * step;
    d += ` C${cp1x.toFixed(2)},${cp1y.toFixed(2)} ${cp2x.toFixed(2)},${cp2y.toFixed(2)} ${p1.x.toFixed(2)},${p1.y.toFixed(2)}`;
  }
  return d;
}
