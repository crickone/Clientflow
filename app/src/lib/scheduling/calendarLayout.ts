import { baseName, groupFor, type GroupName } from "@/lib/booking/treatmentGroups";

export const CALENDAR_HOUR_PX = 108; // 1.8px/min: 20-min slot = 36px (fits 2 lines with zero fake duration inflation)
export const CALENDAR_CARD_GAP = 2;
export const CALENDAR_MIN_CARD_PX = 24;

export interface LayoutSlotInput {
  id: number;
  startMin: number;
  endMin: number;
  /** Primary therapy id (or null if untyped) used for vertical lane affinity. */
  therapyId: number | null;
}

export interface PositionedSlot {
  id: number;
  topPx: number;
  heightPx: number;
  col: number;
  cols: number;
  colSpan: number;
  leftPct: number;
  widthPct: number;
  /** True when the slot is too short for 2 stacked lines and should render 1 inline row. */
  compact: boolean;
}

export interface CalendarTherapyLike {
  id: number;
  name: string;
  colourHex: string;
}

export interface LegendGroup {
  key: string;
  label: string;
  colourHex: string;
  therapyIds: number[];
  /** Individual therapy names included in this chip (for hover tooltip). */
  therapyNames: string[];
  bookedCount: number;
}

export interface DayLane {
  key: string;
  label: string;
  colourHex: string;
  therapyIds: number[];
  /** Default therapy id for quick "+ Book" action (set when lane represents one single therapy). */
  primaryTherapyId: number | null;
}

export function hmToMin(hm: string): number {
  const [h, m] = hm.split(":").map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

export function shortTherapyLabel(name: string): string {
  return name.replace(/\s*Therapy$/i, "").trim();
}

/**
 * Pack a single day's (or single lane's) appointments into non-overlapping columns.
 *
 * Key invariants:
 * 1. Collisions are computed from REAL start/end times (never inflated to a
 *    40-minute floor), so back-to-back 20-minute Infrared sessions (10:10-10:30
 *    and 10:30-10:50) stack cleanly underneath each other instead of staircasing
 *    into extra columns.
 * 2. Same-therapy lane affinity: when multiple columns are free at `startMin`,
 *    prefer the column whose previous appointment had the same primary therapy
 *    so consecutive Infrared / HBOT / HFEM sessions stay aligned vertically.
 * 3. Rightward span expansion: after columns are assigned in a cluster, widen
 *    any slot rightward across adjacent columns that remain free during its
 *    entire interval so trailing slots don't stay artificially cramped.
 */
export function packDaySlots(
  rawItems: LayoutSlotInput[],
  windowStartMin: number,
  pxPerMin: number = CALENDAR_HOUR_PX / 60,
): PositionedSlot[] {
  if (rawItems.length === 0) return [];

  const items = rawItems
    .map((it) => {
      const s = it.startMin;
      // Guard only against malformed 0-length records; real >= 10m durations stay exact.
      const e = Math.max(it.endMin, s + 10);
      return { ...it, s, e };
    })
    .sort((a, b) => a.s - b.s || b.e - b.s - (a.e - a.s) || (a.therapyId ?? 0) - (b.therapyId ?? 0) || a.id - b.id);

  // Split into connected overlapping clusters first.
  const clusters: (typeof items)[] = [];
  let current: typeof items = [];
  let clusterEnd = -Infinity;
  for (const it of items) {
    if (current.length > 0 && it.s >= clusterEnd) {
      clusters.push(current);
      current = [];
      clusterEnd = -Infinity;
    }
    current.push(it);
    clusterEnd = Math.max(clusterEnd, it.e);
  }
  if (current.length > 0) clusters.push(current);

  const out: PositionedSlot[] = [];

  for (const cluster of clusters) {
    const colEnds: number[] = [];
    const colLastTherapy: (number | null)[] = [];
    const colItems: (typeof cluster)[] = [];
    const assignedCol: number[] = [];

    for (let i = 0; i < cluster.length; i += 1) {
      const it = cluster[i];

      // 1. Prefer a free column whose previous item was the same therapy.
      let c = -1;
      if (it.therapyId != null) {
        for (let k = 0; k < colEnds.length; k += 1) {
          if (colEnds[k] <= it.s && colLastTherapy[k] === it.therapyId) {
            c = k;
            break;
          }
        }
      }
      // 2. Otherwise pick the leftmost free column.
      if (c === -1) {
        c = colEnds.findIndex((end) => end <= it.s);
      }
      // 3. Otherwise open a new column.
      if (c === -1) {
        c = colEnds.length;
        colEnds.push(it.e);
        colLastTherapy.push(it.therapyId);
        colItems.push([it]);
      } else {
        colEnds[c] = it.e;
        colLastTherapy[c] = it.therapyId;
        colItems[c].push(it);
      }
      assignedCol[i] = c;
    }

    const numCols = colEnds.length;
    const unitWidth = 100 / numCols;

    for (let i = 0; i < cluster.length; i += 1) {
      const it = cluster[i];
      const col = assignedCol[i];

      // Expand rightward across adjacent columns that have zero overlap with [it.s, it.e).
      let colSpan = 1;
      for (let nextCol = col + 1; nextCol < numCols; nextCol += 1) {
        const collides = colItems[nextCol].some((other) => other.s < it.e && other.e > it.s);
        if (collides) break;
        colSpan += 1;
      }

      const rawHeight = (it.e - it.s) * pxPerMin - CALENDAR_CARD_GAP;
      const heightPx = Math.max(CALENDAR_MIN_CARD_PX - CALENDAR_CARD_GAP, rawHeight);

      out.push({
        id: it.id,
        topPx: (it.s - windowStartMin) * pxPerMin,
        heightPx,
        col,
        cols: numCols,
        colSpan,
        leftPct: col * unitWidth,
        widthPct: colSpan * unitWidth,
        compact: heightPx < 30,
      });
    }
  }

  return out;
}

function groupLabelForColourBucket(therapies: CalendarTherapyLike[]): string {
  if (therapies.length === 1) return shortTherapyLabel(therapies[0].name);
  const families = new Set(therapies.map((t) => baseName(shortTherapyLabel(t.name))));
  if (families.size === 1) return [...families][0];

  const groups = new Set<GroupName>(therapies.map((t) => groupFor(t.name)));
  if (groups.size === 1) {
    const only = [...groups][0];
    return only === "Massage" ? "Massage & bodywork" : only;
  }
  if (groups.has("Massage") && groups.has("Specialist") && !groups.has("Recovery")) {
    return "Massage & therapies";
  }
  const first = shortTherapyLabel(therapies[0].name);
  return `${first} +${therapies.length - 1}`;
}

/**
 * Collapse active therapies that share the exact same colour into a single
 * clean legend chip (e.g. 14 teal massage treatments -> 1 "Massage & therapies"
 * chip), keeping distinct-colour machines (HBOT, Infrared, HFEM) individual.
 */
export function buildLegendGroups(
  therapyList: CalendarTherapyLike[],
  bookedCountsByTherapyId: Map<number, number>,
): LegendGroup[] {
  const byColour = new Map<string, CalendarTherapyLike[]>();
  for (const t of therapyList) {
    const hex = (t.colourHex || "#6b7280").trim().toLowerCase();
    const arr = byColour.get(hex);
    if (arr) arr.push(t);
    else byColour.set(hex, [t]);
  }

  const out: LegendGroup[] = [];
  for (const [hex, items] of byColour) {
    const therapyIds = items.map((t) => t.id);
    const bookedCount = therapyIds.reduce((acc, id) => acc + (bookedCountsByTherapyId.get(id) ?? 0), 0);
    out.push({
      key: items.length === 1 ? `t-${items[0].id}` : `c-${hex}`,
      label: groupLabelForColourBucket(items),
      colourHex: items[0].colourHex || "#6b7280",
      therapyIds,
      therapyNames: items.map((t) => shortTherapyLabel(t.name)),
      bookedCount,
    });
  }
  return out;
}

/**
 * Build dedicated vertical treatment/room lanes for the Day view.
 * Each distinct-colour therapy (e.g. HBOT, Infrared, HFEM) gets its own lane;
 * therapies sharing a colour bucket (e.g. Massage & therapies) share one lane
 * so a clinic with 17 treatments gets 4 clean, full-width columns instead of 17.
 */
export function buildDayLanes(
  therapyList: CalendarTherapyLike[],
  bookedTherapyIds: ReadonlySet<number>,
): DayLane[] {
  const groups = buildLegendGroups(therapyList, new Map());
  if (groups.length === 0) return [];

  // Keep every lane that either has a booking today OR is one of the first 6
  // collapsed groups (so clinics with <=6 groups always show all machines/rooms).
  const keepAll = groups.length <= 6;
  const lanes: DayLane[] = [];
  for (const g of groups) {
    const hasBooking = g.therapyIds.some((id) => bookedTherapyIds.has(id));
    if (!keepAll && !hasBooking) continue;
    lanes.push({
      key: g.key,
      label: g.label,
      colourHex: g.colourHex,
      therapyIds: g.therapyIds,
      primaryTherapyId: g.therapyIds.length === 1 ? g.therapyIds[0] : null,
    });
  }

  return lanes.length > 0
    ? lanes
    : groups.slice(0, 6).map((g) => ({
        key: g.key,
        label: g.label,
        colourHex: g.colourHex,
        therapyIds: g.therapyIds,
        primaryTherapyId: g.therapyIds.length === 1 ? g.therapyIds[0] : null,
      }));
}

/**
 * One dedicated column per individual active therapy (for the "All therapies"
 * Day view mode), keeping the clinic's configured display order.
 */
export function buildAllTherapyLanes(therapyList: CalendarTherapyLike[]): DayLane[] {
  return therapyList.map((t) => ({
    key: `t-${t.id}`,
    label: shortTherapyLabel(t.name),
    colourHex: t.colourHex || "#6b7280",
    therapyIds: [t.id],
    primaryTherapyId: t.id,
  }));
}
