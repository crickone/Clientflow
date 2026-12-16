/**
 * Pure model for longitudinal client weigh-ins & tape measurements.
 * Shared between client components, coach views, server CRUD, and unit tests.
 */

export type BodyMetricKey = "weightKg" | "waistCm" | "hipsCm" | "chestCm" | "armCm" | "thighCm";

export interface BodyLogEntry {
  id: number;
  loggedAt: number;
  day: string;
  weightKg: number | null;
  waistCm: number | null;
  hipsCm: number | null;
  chestCm: number | null;
  armCm: number | null;
  thighCm: number | null;
  notes: string | null;
}

export interface ValidBodyLogInput {
  day: string | null;
  weightKg: number | null;
  waistCm: number | null;
  hipsCm: number | null;
  chestCm: number | null;
  armCm: number | null;
  thighCm: number | null;
  notes: string | null;
}

export interface BodyMetricSpec {
  key: BodyMetricKey;
  label: string;
  shortLabel: string;
  unit: "kg" | "cm";
  min: number;
  max: number;
  placeholder: string;
}

export const BODY_METRICS: BodyMetricSpec[] = [
  { key: "weightKg", label: "Weight", shortLabel: "Weight", unit: "kg", min: 20, max: 350, placeholder: "e.g. 78.4" },
  { key: "waistCm", label: "Waist", shortLabel: "Waist", unit: "cm", min: 30, max: 250, placeholder: "e.g. 82" },
  { key: "hipsCm", label: "Hips", shortLabel: "Hips", unit: "cm", min: 40, max: 250, placeholder: "e.g. 98" },
  { key: "chestCm", label: "Chest", shortLabel: "Chest", unit: "cm", min: 40, max: 250, placeholder: "e.g. 102" },
  { key: "armCm", label: "Arm", shortLabel: "Arm", unit: "cm", min: 15, max: 120, placeholder: "e.g. 36" },
  { key: "thighCm", label: "Thigh", shortLabel: "Thigh", unit: "cm", min: 25, max: 150, placeholder: "e.g. 58" },
];

export const BODY_METRIC_BY_KEY: Record<BodyMetricKey, BodyMetricSpec> = Object.fromEntries(
  BODY_METRICS.map((m) => [m.key, m]),
) as Record<BodyMetricKey, BodyMetricSpec>;

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function parseOptionalMetric(raw: unknown, spec: BodyMetricSpec): { ok: true; value: number | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === "") return { ok: true, value: null };
  const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw.trim().replace(",", ".")) : NaN;
  if (!Number.isFinite(n)) return { ok: false, error: `${spec.label} needs to be a number.` };
  if (n < spec.min || n > spec.max) {
    return { ok: false, error: `${spec.label} should be between ${spec.min} and ${spec.max} ${spec.unit}.` };
  }
  return { ok: true, value: round1(n) };
}

export function parseBodyLogInput(
  raw: Record<string, unknown>,
): { ok: true; value: ValidBodyLogInput } | { ok: false; error: string } {
  const out: ValidBodyLogInput = {
    day: null,
    weightKg: null,
    waistCm: null,
    hipsCm: null,
    chestCm: null,
    armCm: null,
    thighCm: null,
    notes: null,
  };

  if (typeof raw.day === "string" && raw.day.trim()) {
    const d = raw.day.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return { ok: false, error: "Pick a valid date." };
    out.day = d;
  }

  let hasAny = false;
  for (const spec of BODY_METRICS) {
    const parsed = parseOptionalMetric(raw[spec.key], spec);
    if (!parsed.ok) return parsed;
    out[spec.key] = parsed.value;
    if (parsed.value !== null) hasAny = true;
  }

  if (!hasAny) {
    return { ok: false, error: "Enter at least one measurement (weight or tape)." };
  }

  if (typeof raw.notes === "string") {
    const clean = raw.notes.replace(/\s+/g, " ").trim().slice(0, 300);
    out.notes = clean || null;
  }

  return { ok: true, value: out };
}

/** Chronological chart points (oldest → newest) for a single metric, ready for `<TrendChart />`. */
export function metricPoints(logs: BodyLogEntry[], key: BodyMetricKey): Array<{ at: number; value: number }> {
  return [...logs]
    .filter((l) => l[key] !== null)
    .sort((a, b) => a.loggedAt - b.loggedAt || a.id - b.id)
    .map((l) => ({ at: l.loggedAt, value: l[key]! }));
}

export interface MetricSummary {
  latest: number;
  latestAt: number;
  earliest: number | null;
  delta: number | null;
  count: number;
}

/** Latest value and total change since the client's first entry for that metric. */
export function metricSummary(logs: BodyLogEntry[], key: BodyMetricKey): MetricSummary | null {
  const pts = metricPoints(logs, key);
  if (pts.length === 0) return null;
  const first = pts[0];
  const last = pts[pts.length - 1];
  const delta = pts.length > 1 ? round1(last.value - first.value) : null;
  return {
    latest: last.value,
    latestAt: last.at,
    earliest: pts.length > 1 ? first.value : null,
    delta,
    count: pts.length,
  };
}

export function formatBodyValue(key: BodyMetricKey, value: number): string {
  const spec = BODY_METRIC_BY_KEY[key];
  const s = round1(value).toFixed(1).replace(/\.0$/, "");
  return `${s} ${spec.unit}`;
}

export function formatBodyDelta(key: BodyMetricKey, delta: number): string {
  const spec = BODY_METRIC_BY_KEY[key];
  const r = round1(delta);
  if (r === 0) return `0 ${spec.unit}`;
  const sign = r > 0 ? "+" : "";
  const s = r.toFixed(1).replace(/\.0$/, "");
  return `${sign}${s} ${spec.unit}`;
}

/** Turn a YYYY-MM-DD date string into a midday UTC timestamp for clean chart plotting. */
export function timestampForDay(day: string | null, fallbackNow = Date.now()): number {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return fallbackNow;
  const parsed = Date.parse(`${day}T12:00:00Z`);
  return Number.isFinite(parsed) ? parsed : fallbackNow;
}
