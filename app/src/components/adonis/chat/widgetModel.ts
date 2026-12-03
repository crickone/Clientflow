/**
 * Pure schema & strict parser for inline interactive workspace widgets
 * emitted by Adonis inside ```adonis-widget fenced blocks.
 *
 * Pure data only — zero raw HTML, zero eval, zero external libraries.
 */

export type MetricTone = "positive" | "negative" | "neutral";

export interface MetricsWidgetSpec {
  kind: "metrics";
  title?: string;
  items: Array<{
    label: string;
    value: string;
    delta?: string;
    tone?: MetricTone;
    note?: string;
  }>;
}

export interface ChartWidgetSpec {
  kind: "chart";
  chartType: "bar" | "line";
  title: string;
  subtitle?: string;
  unitPrefix?: string;
  unitSuffix?: string;
  points: Array<{
    label: string;
    value: number;
    note?: string;
  }>;
}

export interface DiffWidgetSpec {
  kind: "diff";
  title: string;
  subtitle?: string;
  beforeLabel: string;
  afterLabel: string;
  rows: Array<{
    label: string;
    before: string;
    after: string;
    delta?: string;
  }>;
}

export interface ChecklistWidgetSpec {
  kind: "checklist";
  title: string;
  items: Array<{
    label: string;
    detail?: string;
    done: boolean;
  }>;
}

export type AdonisWidgetSpec =
  | MetricsWidgetSpec
  | ChartWidgetSpec
  | DiffWidgetSpec
  | ChecklistWidgetSpec;

function cleanStr(v: unknown, max: number): string {
  if (typeof v !== "string" && typeof v !== "number") return "";
  return String(v).replace(/\s+/g, " ").trim().slice(0, max);
}

function optionalStr(v: unknown, max: number): string | undefined {
  const s = cleanStr(v, max);
  return s || undefined;
}

function parseTone(v: unknown): MetricTone {
  return v === "positive" || v === "negative" ? v : "neutral";
}

export function formatChartValue(
  value: number,
  unitPrefix?: string,
  unitSuffix?: string,
): string {
  const formatted = Number.isInteger(value)
    ? value.toLocaleString("en-IE")
    : value.toLocaleString("en-IE", { maximumFractionDigits: 2 });
  return `${unitPrefix ?? ""}${formatted}${unitSuffix ?? ""}`;
}

export function parseWidgetSpec(raw: string): AdonisWidgetSpec | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;
  const kind = obj.kind;

  if (kind === "metrics") {
    if (!Array.isArray(obj.items)) return null;
    const items = obj.items
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
      .map((x) => ({
        label: cleanStr(x.label, 60),
        value: cleanStr(x.value, 40),
        delta: optionalStr(x.delta, 30),
        tone: parseTone(x.tone),
        note: optionalStr(x.note, 90),
      }))
      .filter((x) => x.label && x.value)
      .slice(0, 6);
    if (items.length === 0) return null;
    return {
      kind: "metrics",
      title: optionalStr(obj.title, 90),
      items,
    };
  }

  if (kind === "chart") {
    const title = cleanStr(obj.title, 100);
    const chartType = obj.chartType === "line" ? "line" : "bar";
    if (!title || !Array.isArray(obj.points)) return null;
    const points = obj.points
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
      .map((x) => ({
        label: cleanStr(x.label, 48),
        value: Number(x.value),
        note: optionalStr(x.note, 100),
      }))
      .filter((x) => x.label && Number.isFinite(x.value))
      .slice(0, 24);
    if (points.length < 2) return null;
    return {
      kind: "chart",
      chartType,
      title,
      subtitle: optionalStr(obj.subtitle, 120),
      unitPrefix: optionalStr(obj.unitPrefix, 8),
      unitSuffix: optionalStr(obj.unitSuffix, 10),
      points,
    };
  }

  if (kind === "diff") {
    const title = cleanStr(obj.title, 100);
    if (!title || !Array.isArray(obj.rows)) return null;
    const rows = obj.rows
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
      .map((x) => ({
        label: cleanStr(x.label, 70),
        before: cleanStr(x.before, 140),
        after: cleanStr(x.after, 140),
        delta: optionalStr(x.delta, 40),
      }))
      .filter((x) => x.label && (x.before || x.after))
      .slice(0, 12);
    if (rows.length === 0) return null;
    return {
      kind: "diff",
      title,
      subtitle: optionalStr(obj.subtitle, 120),
      beforeLabel: cleanStr(obj.beforeLabel, 32) || "Before",
      afterLabel: cleanStr(obj.afterLabel, 32) || "After",
      rows,
    };
  }

  if (kind === "checklist") {
    const title = cleanStr(obj.title, 100);
    if (!title || !Array.isArray(obj.items)) return null;
    const items = obj.items
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
      .map((x) => ({
        label: cleanStr(x.label, 140),
        detail: optionalStr(x.detail, 160),
        done: x.done === true,
      }))
      .filter((x) => x.label)
      .slice(0, 15);
    if (items.length === 0) return null;
    return {
      kind: "checklist",
      title,
      items,
    };
  }

  return null;
}
