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

/**
 * A stored start pattern, normalised once for every comparison: no interval
 * is Any free time (an offset then means nothing), and an interval with no
 * offset starts on :00. The change check and the summary both use it, so
 * they never disagree.
 */
export function normalStart(interval: number | null, offset: number | null): { slotIntervalMinutes: number | null; slotOffsetMinutes: number | null } {
  return interval == null ? { slotIntervalMinutes: null, slotOffsetMinutes: null } : { slotIntervalMinutes: interval, slotOffsetMinutes: offset ?? 0 };
}

/** A comparable key for a start pattern: "any" or "<interval>:<offset>". */
function startKey(interval: number | null, offset: number | null): string {
  const n = normalStart(interval, offset);
  return n.slotIntervalMinutes == null ? "any" : `${n.slotIntervalMinutes}:${n.slotOffsetMinutes}`;
}

/** The columns that change on one row. Empty when nothing would change. */
export function rowUpdate(row: BulkTherapyRow, ch: BulkTherapyChanges): Checked<TherapySet> {
  const set: TherapySet = {};
  if (ch.start && startKey(row.slotIntervalMinutes, row.slotOffsetMinutes) !== startKey(ch.start.slotIntervalMinutes, ch.start.slotOffsetMinutes)) {
    Object.assign(set, normalStart(ch.start.slotIntervalMinutes, ch.start.slotOffsetMinutes));
  }
  if (ch.gap && row.bufferMinutes !== ch.gap.bufferMinutes) set.bufferMinutes = ch.gap.bufferMinutes;
  if (ch.staffing && row.staffing !== ch.staffing) set.staffing = ch.staffing;
  if (ch.price) {
    const next = nextPrice(row.defaultPriceEur, ch.price);
    if (next == null) return { ok: false, error: `The price of ${row.name} would go below €0.` };
    if (next !== row.defaultPriceEur) set.defaultPriceEur = next;
  }
  if (ch.durationMinutes !== undefined && row.defaultDurationMinutes !== ch.durationMinutes) set.defaultDurationMinutes = ch.durationMinutes;
  if (ch.isActive !== undefined && row.isActive !== ch.isActive) set.isActive = ch.isActive;
  return { ok: true, value: set };
}

export interface BulkPlan {
  /** One entry per row that changes. */
  updates: { id: number; name: string; set: TherapySet }[];
  /** One line per requested change, e.g. "Price: €80 -> €85 on 5, €50 -> €55 on 6". */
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
  /** False when the field is not asked for. */
  asked: boolean;
  /** A comparable value for a row: rows with equal values group together. */
  raw: (row: BulkTherapyRow) => string | number | boolean | null;
  /** How a row's value reads in the summary. */
  show: (row: BulkTherapyRow) => string;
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
      asked: ch.start !== undefined,
      raw: (r) => startKey(r.slotIntervalMinutes, r.slotOffsetMinutes),
      show: (r) => startLabel(r.slotIntervalMinutes, r.slotOffsetMinutes),
    },
    { title: "Gap after each session", asked: ch.gap !== undefined, raw: (r) => r.bufferMinutes, show: (r) => gapLabel(r.bufferMinutes, opts.businessGapMinutes) },
    { title: "Who it needs", asked: ch.staffing !== undefined, raw: (r) => r.staffing, show: (r) => STAFFING_LABEL[r.staffing] },
    { title: "Price", asked: ch.price !== undefined, raw: (r) => r.defaultPriceEur, show: (r) => `€${money(r.defaultPriceEur)}` },
    { title: "Session length", asked: ch.durationMinutes !== undefined, raw: (r) => r.defaultDurationMinutes, show: (r) => `${r.defaultDurationMinutes} min` },
    { title: "Active", asked: ch.isActive !== undefined, raw: (r) => r.isActive, show: (r) => (r.isActive ? "Active" : "Inactive") },
  ];

  const lines: string[] = [];
  for (const f of fields) {
    if (!f.asked) continue;
    const groups = new Map<string, { from: string; to: string; n: number }>();
    const same = new Map<string, { label: string; n: number }>();
    for (const { row, next } of pairs) {
      const from = f.raw(row);
      const to = f.raw(next);
      if (from === to) {
        const key = JSON.stringify(to);
        const s = same.get(key);
        if (s) s.n += 1;
        else same.set(key, { label: f.show(next), n: 1 });
        continue;
      }
      const key = JSON.stringify([from, to]);
      const g = groups.get(key);
      if (g) g.n += 1;
      else groups.set(key, { from: f.show(row), to: f.show(next), n: 1 });
    }
    const list = [...groups.values()].sort((a, b) => b.n - a.n || a.from.localeCompare(b.from));
    const kept = [...same.values()].map((s) => `already ${s.label} on ${s.n}`);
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

/**
 * The rows the tool's selector picks: the ids given, else the name match;
 * both = rows matching both. An id that does not exist is refused, so a
 * mistyped id never quietly drops out of the change.
 */
export function matchTherapies<T extends Pick<BulkTherapyRow, "id" | "name">>(
  rows: T[],
  sel: { therapyIds?: unknown; nameContains?: unknown },
): Checked<T[]> {
  if (sel.therapyIds !== undefined && sel.therapyIds !== null && !Array.isArray(sel.therapyIds)) {
    return { ok: false, error: "therapyIds must be a list of treatment ids." };
  }
  const given = Array.isArray(sel.therapyIds) ? sel.therapyIds : [];
  if (!given.every((n) => typeof n === "number" && Number.isInteger(n) && n > 0)) {
    return { ok: false, error: "therapyIds must be whole numbers, 1 or more." };
  }
  const ids = given as number[];
  const known = new Set(rows.map((r) => r.id));
  const missing = [...new Set(ids.filter((id) => !known.has(id)))];
  if (missing.length === 1) return { ok: false, error: `Treatment #${missing[0]} does not exist.` };
  if (missing.length > 1) return { ok: false, error: `Treatments #${missing.join(", #")} do not exist.` };
  const term = typeof sel.nameContains === "string" ? sel.nameContains.trim().toLowerCase() : "";
  if (ids.length === 0 && term === "") return { ok: true, value: [] };
  return { ok: true, value: rows.filter((r) => (ids.length === 0 || ids.includes(r.id)) && (term === "" || r.name.toLowerCase().includes(term))) };
}

/**
 * The tool's `set` object (plain fields, no union types: some models reject
 * `type: [..]`) as a requested change. Empty fields are left out. Fields
 * that conflict or have the wrong type are refused with a plain reason.
 */
export function fromToolSet(set: unknown): Checked<BulkTherapyInput> {
  if (set !== undefined && set !== null && (typeof set !== "object" || Array.isArray(set))) {
    return { ok: false, error: "set must be an object of the fields to change." };
  }
  const s = (set ?? {}) as Record<string, unknown>;
  const has = (k: string) => s[k] !== undefined && s[k] !== null && s[k] !== "";
  for (const k of ["startEvery", "startingAt", "gapMinutes", "priceSet", "priceIncreaseBy", "priceDecreaseBy", "durationMinutes"]) {
    if (has(k) && (typeof s[k] !== "number" || !Number.isFinite(s[k]))) return { ok: false, error: `${k} must be a number.` };
  }
  for (const k of ["gapStandard", "active"]) {
    if (s[k] !== undefined && s[k] !== null && typeof s[k] !== "boolean") return { ok: false, error: `${k} must be true or false.` };
  }
  if (has("startPreset") && (has("startEvery") || has("startingAt"))) {
    return { ok: false, error: "Give startPreset, or startEvery with startingAt. Not both." };
  }
  if (has("startingAt") && !has("startEvery")) return { ok: false, error: "startingAt needs startEvery." };
  if (s.gapStandard === true && has("gapMinutes")) return { ok: false, error: "Give gapStandard or gapMinutes. Not both." };
  const prices = ["priceSet", "priceIncreaseBy", "priceDecreaseBy"].filter(has);
  if (prices.length > 1) return { ok: false, error: "Give only one of priceSet, priceIncreaseBy and priceDecreaseBy." };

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
  return { ok: true, value: out };
}

// ─── The approved treatments, frozen (Adonis) ────────────────────────────────

/** The columns each requested field reads; the snapshot holds these (and the name). */
const SNAPSHOT_COLUMNS: Record<keyof BulkTherapyInput, (keyof BulkTherapyRow)[]> = {
  start: ["slotIntervalMinutes", "slotOffsetMinutes"],
  gap: ["bufferMinutes"],
  staffing: ["staffing"],
  price: ["defaultPriceEur"],
  durationMinutes: ["defaultDurationMinutes"],
  isActive: ["isActive"],
};

/** One treatment as it stood when a change was suggested: its id, name and the columns the change touches. */
export type TherapySnapshot = { id: number } & Partial<Omit<BulkTherapyRow, "id">>;

/** The matched rows as they stand now, for the fields `request` changes. */
export function snapshotRows(rows: BulkTherapyRow[], request: BulkTherapyInput): TherapySnapshot[] {
  const cols: (keyof BulkTherapyRow)[] = ["name", ...(Object.keys(request) as (keyof BulkTherapyInput)[]).flatMap((k) => SNAPSHOT_COLUMNS[k] ?? [])];
  return rows.map((r) => {
    const snap: Record<string, unknown> = { id: r.id };
    for (const c of cols) snap[c] = r[c];
    return snap as TherapySnapshot;
  });
}

/**
 * True when `current` (what the selector matches now) is the same set of
 * treatments as the snapshot, each with the same values. Anything else,
 * including a snapshot of the wrong shape, is false.
 */
export function matchesSnapshot(current: BulkTherapyRow[], expected: unknown): boolean {
  if (!Array.isArray(expected) || expected.length !== current.length) return false;
  const byId = new Map(current.map((r) => [r.id, r as unknown as Record<string, unknown>]));
  const seen = new Set<number>();
  for (const e of expected) {
    if (!e || typeof e !== "object") return false;
    const snap = e as Record<string, unknown>;
    const id = snap.id;
    if (typeof id !== "number" || seen.has(id)) return false;
    const row = byId.get(id);
    if (!row) return false;
    seen.add(id);
    for (const [k, v] of Object.entries(snap)) {
      if (!(k in row) || row[k] !== v) return false;
    }
  }
  return true;
}

/** "Swedish Massage, Deep Tissue Massage and 3 more". */
export function namesLine(names: string[], max = 5): string {
  if (names.length <= max) {
    return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0] ?? "";
  }
  return `${names.slice(0, max).join(", ")} and ${names.length - max} more`;
}

/** The asked-for values alone, for when the treatments cannot be read: "Price: up by €5; Active: Inactive". */
export function describeRequest(ch: BulkTherapyChanges): string[] {
  const out: string[] = [];
  if (ch.start) out.push(`Start times: ${startLabel(ch.start.slotIntervalMinutes, ch.start.slotOffsetMinutes)}`);
  if (ch.gap) out.push(`Gap after each session: ${ch.gap.bufferMinutes == null ? "Standard" : ch.gap.bufferMinutes}`);
  if (ch.staffing) out.push(`Who it needs: ${STAFFING_LABEL[ch.staffing]}`);
  if (ch.price) {
    const a = money(ch.price.amount);
    out.push(`Price: ${ch.price.mode === "set" ? `€${a}` : ch.price.mode === "increase" ? `up by €${a}` : `down by €${a}`}`);
  }
  if (ch.durationMinutes !== undefined) out.push(`Session length: ${ch.durationMinutes} min`);
  if (ch.isActive !== undefined) out.push(`Active: ${ch.isActive ? "Active" : "Inactive"}`);
  return out;
}
