/**
 * PURE rules for changing several treatments at once: the quick picks on the
 * treatments list, the checks on what is asked for, the new values per
 * treatment and the plain summary the operator reads before applying. No DB,
 * no `server-only`. Used by the bulk edit dialog (components/settings/
 * TherapyBulkEdit), the server action (app/settings/therapies/actions) and
 * Adonis's update_therapies tool (lib/agents/tools.therapies), all through
 * ./bulkApply.
 *
 * The booking-time rules are the single editor's: lib/scheduling/slotPattern
 * parseSlotPattern decides what a start pattern or a gap may be.
 */

import { START_PRESETS, type StartPreset } from "@/lib/scheduling/bookingTimes";
import { parseSlotPattern } from "@/lib/scheduling/slotPattern";

export type Staffing = "whole" | "setup";

/** The columns a bulk change reads and writes on a therapies row. */
export interface BulkTherapyRow {
  id: number;
  name: string;
  defaultDurationMinutes: number;
  defaultPriceEur: number;
  isActive: boolean;
  staffing: Staffing;
  slotIntervalMinutes: number | null;
  slotOffsetMinutes: number | null;
  bufferMinutes: number | null;
}

// ─── Quick picks ─────────────────────────────────────────────────────────────

export type QuickPick = "massages" | "min30" | "min60" | "none";

export const QUICK_PICKS: { key: QuickPick; label: string }[] = [
  { key: "massages", label: "All massages" },
  { key: "min30", label: "All 30-minute" },
  { key: "min60", label: "All 60-minute" },
  { key: "none", label: "None" },
];

/** The ids a quick pick ticks, in list order. */
export function quickPick(rows: Pick<BulkTherapyRow, "id" | "name" | "defaultDurationMinutes">[], key: QuickPick): number[] {
  switch (key) {
    case "massages":
      return rows.filter((r) => r.name.toLowerCase().includes("massage")).map((r) => r.id);
    case "min30":
      return rows.filter((r) => r.defaultDurationMinutes === 30).map((r) => r.id);
    case "min60":
      return rows.filter((r) => r.defaultDurationMinutes === 60).map((r) => r.id);
    default:
      return [];
  }
}

// ─── What is asked for ───────────────────────────────────────────────────────

export type PresetKey = Exclude<StartPreset, "custom">;
export type PriceMode = "set" | "increase" | "decrease";

/** A requested change. A field left out is kept as is. */
export interface BulkTherapyInput {
  start?: { preset: PresetKey } | { every: number | string; startingAt?: number | string | null };
  /** "standard" = the business's standard gap (stored as blank). */
  gap?: number | string | "standard";
  staffing?: Staffing;
  price?: { mode: PriceMode; amount: number | string };
  durationMinutes?: number | string;
  isActive?: boolean;
}

/** A checked change, in stored values. */
export interface BulkTherapyChanges {
  start?: { slotIntervalMinutes: number | null; slotOffsetMinutes: number | null };
  gap?: { bufferMinutes: number | null };
  staffing?: Staffing;
  price?: { mode: PriceMode; amount: number };
  durationMinutes?: number;
  isActive?: boolean;
}

type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

const isBlank = (v: unknown) => v == null || String(v).trim() === "";

/** Checks a requested change with the single editor's rules. */
export function checkBulkChanges(input: BulkTherapyInput): Checked<BulkTherapyChanges> {
  const out: BulkTherapyChanges = {};

  if (input.start) {
    if ("preset" in input.start) {
      const p = START_PRESETS.find((x) => x.key === (input.start as { preset: string }).preset);
      if (!p) return { ok: false, error: "Pick a start time choice." };
      out.start = { slotIntervalMinutes: p.interval, slotOffsetMinutes: p.offset };
    } else {
      // Custom: Every is required (blank fails as out of range, as in the editor).
      const every = isBlank(input.start.every) ? "0" : String(input.start.every);
      const at = isBlank(input.start.startingAt) ? "" : String(input.start.startingAt);
      const parsed = parseSlotPattern({ interval: every, offset: at, gap: "" });
      if (!parsed.ok) return { ok: false, error: parsed.error };
      out.start = { slotIntervalMinutes: parsed.value.slotIntervalMinutes, slotOffsetMinutes: parsed.value.slotOffsetMinutes };
    }
  }

  if (input.gap !== undefined) {
    if (input.gap === "standard") out.gap = { bufferMinutes: null };
    else {
      if (isBlank(input.gap)) return { ok: false, error: "Give a gap in minutes, or pick Standard." };
      const parsed = parseSlotPattern({ interval: "", offset: "", gap: String(input.gap) });
      if (!parsed.ok) return { ok: false, error: parsed.error };
      out.gap = { bufferMinutes: parsed.value.bufferMinutes };
    }
  }

  if (input.staffing !== undefined) {
    if (input.staffing !== "whole" && input.staffing !== "setup") return { ok: false, error: "Who it needs must be whole or setup." };
    out.staffing = input.staffing;
  }

  if (input.price) {
    const { mode } = input.price;
    if (mode !== "set" && mode !== "increase" && mode !== "decrease") return { ok: false, error: "Pick how to change the price." };
    const amount = isBlank(input.price.amount) ? Number.NaN : Number(input.price.amount);
    if (!Number.isFinite(amount) || amount < 0) return { ok: false, error: "The price amount must be a number, 0 or more." };
    if (mode !== "set" && amount === 0) return { ok: false, error: "Give an amount to change the price by." };
    out.price = { mode, amount: cents(amount) };
  }

  if (input.durationMinutes !== undefined) {
    const n = isBlank(input.durationMinutes) ? Number.NaN : Number(input.durationMinutes);
    if (!Number.isInteger(n) || n <= 0) return { ok: false, error: "Session length must be a whole number of minutes, 1 or more." };
    out.durationMinutes = n;
  }

  if (input.isActive !== undefined) {
    if (typeof input.isActive !== "boolean") return { ok: false, error: "Active must be yes or no." };
    out.isActive = input.isActive;
  }

  if (Object.keys(out).length === 0) return { ok: false, error: "Pick at least one change." };
  return { ok: true, value: out };
}

const cents = (n: number) => Math.round(n * 100) / 100;

// ─── New values and the summary ──────────────────────────────────────────────

export type TherapySet = Partial<
  Pick<BulkTherapyRow, "slotIntervalMinutes" | "slotOffsetMinutes" | "bufferMinutes" | "staffing" | "defaultPriceEur" | "defaultDurationMinutes" | "isActive">
>;

/** The new price for one row, or null when it would go below 0. */
function nextPrice(current: number, price: NonNullable<BulkTherapyChanges["price"]>): number | null {
  const next = price.mode === "set" ? price.amount : price.mode === "increase" ? current + price.amount : current - price.amount;
  const rounded = cents(next);
  return rounded < 0 ? null : rounded;
}

/** The columns that change on one row. Empty when nothing would change. */
export function rowUpdate(row: BulkTherapyRow, ch: BulkTherapyChanges): Checked<TherapySet> {
  const set: TherapySet = {};
  if (ch.start && (row.slotIntervalMinutes !== ch.start.slotIntervalMinutes || row.slotOffsetMinutes !== ch.start.slotOffsetMinutes)) {
    set.slotIntervalMinutes = ch.start.slotIntervalMinutes;
    set.slotOffsetMinutes = ch.start.slotOffsetMinutes;
  }
  if (ch.gap && row.bufferMinutes !== ch.gap.bufferMinutes) set.bufferMinutes = ch.gap.bufferMinutes;
  if (ch.staffing && row.staffing !== ch.staffing) set.staffing = ch.staffing;
  if (ch.price) {
    const next = nextPrice(row.defaultPriceEur, ch.price);
    if (next == null) return { ok: false, error: `The price of ${row.name} would go below EUR 0.` };
    if (next !== row.defaultPriceEur) set.defaultPriceEur = next;
  }
  if (ch.durationMinutes !== undefined && row.defaultDurationMinutes !== ch.durationMinutes) set.defaultDurationMinutes = ch.durationMinutes;
  if (ch.isActive !== undefined && row.isActive !== ch.isActive) set.isActive = ch.isActive;
  return { ok: true, value: set };
}

export interface BulkPlan {
  /** One entry per row that changes. */
  updates: { id: number; name: string; set: TherapySet }[];
  /** One line per requested change, e.g. "Price: EUR 80 -> 85 on 5, EUR 50 -> 55 on 6". */
  lines: string[];
}

export interface Noun {
  one: string;
  many: string;
}
const TREATMENT: Noun = { one: "treatment", many: "treatments" };

/** "80", "82.50". */
export function money(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

/** The short name of a start pattern, for the summary. */
export function startLabel(interval: number | null, offset: number | null): string {
  if (interval == null) return "Any free time";
  const o = offset ?? 0;
  const p = START_PRESETS.find((x) => x.interval === interval && x.offset === o);
  if (p) return p.label;
  return `Every ${interval} minutes from :${String(o).padStart(2, "0")}`;
}

const gapLabel = (gap: number | null, businessGap: number) => (gap == null ? `Standard (${businessGap})` : String(gap));
export const STAFFING_LABEL: Record<Staffing, string> = { whole: "Whole time", setup: "Sets it up" };

interface Field {
  title: string;
  /** Rows' from/to labels, or null when the field is not asked for. */
  pair: (row: BulkTherapyRow, next: BulkTherapyRow) => { from: string; to: string } | null;
}

/**
 * Works out the change for every row, and the summary. Refuses (with the
 * treatment's name) when a price would go below 0.
 */
export function planBulkUpdate(
  rows: BulkTherapyRow[],
  ch: BulkTherapyChanges,
  opts: { businessGapMinutes: number; noun?: Noun },
): Checked<BulkPlan> {
  const noun = opts.noun ?? TREATMENT;
  const updates: BulkPlan["updates"] = [];
  const pairs: { row: BulkTherapyRow; next: BulkTherapyRow }[] = [];
  for (const row of rows) {
    const u = rowUpdate(row, ch);
    if (!u.ok) return u;
    if (Object.keys(u.value).length > 0) updates.push({ id: row.id, name: row.name, set: u.value });
    pairs.push({ row, next: { ...row, ...u.value } });
  }

  const fields: Field[] = [
    {
      title: "Start times",
      pair: (r, n) => (ch.start ? { from: startLabel(r.slotIntervalMinutes, r.slotOffsetMinutes), to: startLabel(n.slotIntervalMinutes, n.slotOffsetMinutes) } : null),
    },
    {
      title: "Gap after each session",
      pair: (r, n) => (ch.gap ? { from: gapLabel(r.bufferMinutes, opts.businessGapMinutes), to: gapLabel(n.bufferMinutes, opts.businessGapMinutes) } : null),
    },
    { title: "Who it needs", pair: (r, n) => (ch.staffing ? { from: STAFFING_LABEL[r.staffing], to: STAFFING_LABEL[n.staffing] } : null) },
    { title: "Price", pair: (r, n) => (ch.price ? { from: `EUR ${money(r.defaultPriceEur)}`, to: money(n.defaultPriceEur) } : null) },
    {
      title: "Session length",
      pair: (r, n) => (ch.durationMinutes !== undefined ? { from: `${r.defaultDurationMinutes} min`, to: `${n.defaultDurationMinutes} min` } : null),
    },
    { title: "Active", pair: (r, n) => (ch.isActive !== undefined ? { from: r.isActive ? "Active" : "Inactive", to: n.isActive ? "Active" : "Inactive" } : null) },
  ];

  const lines: string[] = [];
  for (const f of fields) {
    const groups = new Map<string, { from: string; to: string; n: number }>();
    const same = new Map<string, number>();
    let asked = false;
    for (const { row, next } of pairs) {
      const p = f.pair(row, next);
      if (!p) continue;
      asked = true;
      // Price labels differ ("EUR 80" vs "80"), so compare without the prefix.
      if (p.from.replace(/^EUR /, "") === p.to) {
        same.set(p.to, (same.get(p.to) ?? 0) + 1);
        continue;
      }
      const key = `${p.from}\u0000${p.to}`;
      const g = groups.get(key);
      if (g) g.n += 1;
      else groups.set(key, { from: p.from, to: p.to, n: 1 });
    }
    if (!asked) continue;
    const list = [...groups.values()].sort((a, b) => b.n - a.n || a.from.localeCompare(b.from));
    const kept = [...same.entries()].map(([to, n]) => `already ${f.title === "Price" ? `EUR ${to}` : to} on ${n}`);
    if (list.length === 0) {
      lines.push(`${f.title}: no change, ${kept.join(", ")}`);
    } else if (list.length === 1) {
      const g = list[0];
      lines.push(`${f.title}: ${[`${g.from} -> ${g.to} on ${g.n} ${g.n === 1 ? noun.one : noun.many}`, ...kept].join(", ")}`);
    } else {
      lines.push(`${f.title}: ${[...list.map((g) => `${g.from} -> ${g.to} on ${g.n}`), ...kept].join(", ")}`);
    }
  }
  return { ok: true, value: { updates, lines } };
}

// ─── Which treatments (Adonis) ───────────────────────────────────────────────

/** The rows the tool's selector picks: the ids given, else the name match; both = rows matching both. */
export function matchTherapies<T extends Pick<BulkTherapyRow, "id" | "name">>(
  rows: T[],
  sel: { therapyIds?: unknown; nameContains?: unknown },
): T[] {
  const ids = Array.isArray(sel.therapyIds) ? sel.therapyIds.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
  const term = typeof sel.nameContains === "string" ? sel.nameContains.trim().toLowerCase() : "";
  if (ids.length === 0 && term === "") return [];
  return rows.filter((r) => (ids.length === 0 || ids.includes(r.id)) && (term === "" || r.name.toLowerCase().includes(term)));
}

/**
 * The tool's `set` object (plain fields, no union types: some models reject
 * `type: [..]`) as a requested change. Unknown or empty fields are left out.
 */
export function fromToolSet(set: unknown): BulkTherapyInput {
  const s = (set && typeof set === "object" ? set : {}) as Record<string, unknown>;
  const has = (k: string) => s[k] !== undefined && s[k] !== null && s[k] !== "";
  const out: BulkTherapyInput = {};
  if (has("startEvery")) out.start = { every: s.startEvery as number, startingAt: has("startingAt") ? (s.startingAt as number) : null };
  else if (has("startPreset")) {
    const raw = String(s.startPreset);
    out.start = { preset: (raw === "hourly" ? "hour" : raw) as PresetKey };
  }
  if (s.gapStandard === true) out.gap = "standard";
  else if (has("gapMinutes")) out.gap = s.gapMinutes as number;
  if (has("staffing")) out.staffing = s.staffing as Staffing;
  if (has("priceSet")) out.price = { mode: "set", amount: s.priceSet as number };
  else if (has("priceIncreaseBy")) out.price = { mode: "increase", amount: s.priceIncreaseBy as number };
  else if (has("priceDecreaseBy")) out.price = { mode: "decrease", amount: s.priceDecreaseBy as number };
  if (has("durationMinutes")) out.durationMinutes = s.durationMinutes as number;
  if (typeof s.active === "boolean") out.isActive = s.active;
  return out;
}

/** "Swedish Massage, Deep Tissue Massage and 3 more". */
export function namesLine(names: string[], max = 5): string {
  if (names.length <= max) {
    return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0] ?? "";
  }
  return `${names.slice(0, max).join(", ")} and ${names.length - max} more`;
}

/** The asked-for values alone, for when the treatments cannot be read: "Price: up by EUR 5; Active: Inactive". */
export function describeRequest(ch: BulkTherapyChanges): string[] {
  const out: string[] = [];
  if (ch.start) out.push(`Start times: ${startLabel(ch.start.slotIntervalMinutes, ch.start.slotOffsetMinutes)}`);
  if (ch.gap) out.push(`Gap after each session: ${ch.gap.bufferMinutes == null ? "Standard" : ch.gap.bufferMinutes}`);
  if (ch.staffing) out.push(`Who it needs: ${STAFFING_LABEL[ch.staffing]}`);
  if (ch.price) {
    const a = money(ch.price.amount);
    out.push(`Price: ${ch.price.mode === "set" ? `EUR ${a}` : ch.price.mode === "increase" ? `up by EUR ${a}` : `down by EUR ${a}`}`);
  }
  if (ch.durationMinutes !== undefined) out.push(`Session length: ${ch.durationMinutes} min`);
  if (ch.isActive !== undefined) out.push(`Active: ${ch.isActive ? "Active" : "Inactive"}`);
  return out;
}
