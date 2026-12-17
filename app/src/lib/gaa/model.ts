/**
 * Pure GAA Club domain model: authentic 1–15 GAA pitch formations (plus
 * 13/11/9-a-side underage/junior modes), Goals-Points score math, Google Maps
 * links from Eircodes/addresses, and labels shared by server, UI, and Satori.
 */

export type GaaCode = "hurling" | "football" | "camogie" | "lgfa";
export type GaaPositionGroup = "goalkeeper" | "backs" | "midfield" | "forwards";
export type GaaPreferredSide = "right" | "left" | "both";
export type GaaAvailabilityStatus = "fit" | "doubtful" | "injured" | "unavailable";
export type GaaEventKind = "match" | "training";
export type GaaHomeAway = "home" | "away" | "neutral";
export type GaaEventStatus = "scheduled" | "completed" | "postponed" | "cancelled";
export type GaaRsvpStatus = "in" | "doubtful" | "out";
export type GaaTeamSheetStatus = "draft" | "published";
export type GaaRoleBadge = "captain" | "vice_captain";
export type GaaFormat = 15 | 13 | 11 | 9;

export const GAA_CODE_LABEL: Record<GaaCode, string> = {
  hurling: "Hurling",
  football: "Gaelic Football",
  camogie: "Camogie",
  lgfa: "Ladies Football",
};

export const GAA_POSITION_GROUP_LABEL: Record<GaaPositionGroup, string> = {
  goalkeeper: "Goalkeepers",
  backs: "Backs",
  midfield: "Midfield",
  forwards: "Forwards",
};

export const GAA_AVAILABILITY_LABEL: Record<GaaAvailabilityStatus, string> = {
  fit: "Fit",
  doubtful: "Doubtful",
  injured: "Injured",
  unavailable: "Unavailable",
};

export const GAA_RSVP_LABEL: Record<GaaRsvpStatus, string> = {
  in: "In",
  doubtful: "Doubtful",
  out: "Out",
};

export interface PitchSlotDef {
  slot: number;
  shortLabel: string;
  fullLabel: string;
  group: GaaPositionGroup;
}

export interface PitchLineDef {
  lineKey: string;
  lineLabel: string;
  slots: PitchSlotDef[];
}

const SLOTS_15: PitchLineDef[] = [
  {
    lineKey: "gk",
    lineLabel: "Goalkeeper",
    slots: [{ slot: 1, shortLabel: "GK", fullLabel: "Goalkeeper", group: "goalkeeper" }],
  },
  {
    lineKey: "fb",
    lineLabel: "Full-Back Line",
    slots: [
      { slot: 2, shortLabel: "RCB", fullLabel: "Right Corner-Back", group: "backs" },
      { slot: 3, shortLabel: "FB", fullLabel: "Full-Back", group: "backs" },
      { slot: 4, shortLabel: "LCB", fullLabel: "Left Corner-Back", group: "backs" },
    ],
  },
  {
    lineKey: "hb",
    lineLabel: "Half-Back Line",
    slots: [
      { slot: 5, shortLabel: "RHB", fullLabel: "Right Half-Back", group: "backs" },
      { slot: 6, shortLabel: "CB", fullLabel: "Centre-Back", group: "backs" },
      { slot: 7, shortLabel: "LHB", fullLabel: "Left Half-Back", group: "backs" },
    ],
  },
  {
    lineKey: "mf",
    lineLabel: "Midfield",
    slots: [
      { slot: 8, shortLabel: "MF", fullLabel: "Midfield", group: "midfield" },
      { slot: 9, shortLabel: "MF", fullLabel: "Midfield", group: "midfield" },
    ],
  },
  {
    lineKey: "hf",
    lineLabel: "Half-Forward Line",
    slots: [
      { slot: 10, shortLabel: "RHF", fullLabel: "Right Half-Forward", group: "forwards" },
      { slot: 11, shortLabel: "CF", fullLabel: "Centre-Forward", group: "forwards" },
      { slot: 12, shortLabel: "LHF", fullLabel: "Left Half-Forward", group: "forwards" },
    ],
  },
  {
    lineKey: "ff",
    lineLabel: "Full-Forward Line",
    slots: [
      { slot: 13, shortLabel: "RCF", fullLabel: "Right Corner-Forward", group: "forwards" },
      { slot: 14, shortLabel: "FF", fullLabel: "Full-Forward", group: "forwards" },
      { slot: 15, shortLabel: "LCF", fullLabel: "Left Corner-Forward", group: "forwards" },
    ],
  },
];

const SLOTS_13: PitchLineDef[] = [
  SLOTS_15[0],
  {
    lineKey: "fb",
    lineLabel: "Full-Back Line",
    slots: [
      { slot: 2, shortLabel: "RCB", fullLabel: "Right Corner-Back", group: "backs" },
      { slot: 4, shortLabel: "LCB", fullLabel: "Left Corner-Back", group: "backs" },
    ],
  },
  SLOTS_15[2],
  SLOTS_15[3],
  SLOTS_15[4],
  {
    lineKey: "ff",
    lineLabel: "Full-Forward Line",
    slots: [
      { slot: 13, shortLabel: "RCF", fullLabel: "Right Corner-Forward", group: "forwards" },
      { slot: 15, shortLabel: "LCF", fullLabel: "Left Corner-Forward", group: "forwards" },
    ],
  },
];

const SLOTS_11: PitchLineDef[] = [
  SLOTS_15[0],
  SLOTS_13[1],
  {
    lineKey: "hb",
    lineLabel: "Half-Back Line",
    slots: [
      { slot: 5, shortLabel: "RHB", fullLabel: "Right Half-Back", group: "backs" },
      { slot: 7, shortLabel: "LHB", fullLabel: "Left Half-Back", group: "backs" },
    ],
  },
  SLOTS_15[3],
  {
    lineKey: "hf",
    lineLabel: "Half-Forward Line",
    slots: [
      { slot: 10, shortLabel: "RHF", fullLabel: "Right Half-Forward", group: "forwards" },
      { slot: 12, shortLabel: "LHF", fullLabel: "Left Half-Forward", group: "forwards" },
    ],
  },
  SLOTS_13[5],
];

const SLOTS_9: PitchLineDef[] = [
  { lineKey: "gk", lineLabel: "Goalkeeper", slots: [{ slot: 1, shortLabel: "GK", fullLabel: "Goalkeeper", group: "goalkeeper" }] },
  {
    lineKey: "fb",
    lineLabel: "Full-Back Line",
    slots: [
      { slot: 2, shortLabel: "RCB", fullLabel: "Right Back", group: "backs" },
      { slot: 3, shortLabel: "LCB", fullLabel: "Left Back", group: "backs" },
    ],
  },
  {
    lineKey: "hb",
    lineLabel: "Half-Back Line",
    slots: [
      { slot: 4, shortLabel: "RHB", fullLabel: "Right Half-Back", group: "backs" },
      { slot: 5, shortLabel: "LHB", fullLabel: "Left Half-Back", group: "backs" },
    ],
  },
  {
    lineKey: "mf",
    lineLabel: "Midfield",
    slots: [
      { slot: 6, shortLabel: "MF", fullLabel: "Midfield", group: "midfield" },
      { slot: 7, shortLabel: "MF", fullLabel: "Midfield", group: "midfield" },
    ],
  },
  {
    lineKey: "ff",
    lineLabel: "Forwards",
    slots: [
      { slot: 8, shortLabel: "RF", fullLabel: "Right Forward", group: "forwards" },
      { slot: 9, shortLabel: "LF", fullLabel: "Left Forward", group: "forwards" },
    ],
  },
];

export function normaliseGaaFormat(raw: number | null | undefined): GaaFormat {
  if (raw === 13 || raw === 11 || raw === 9) return raw;
  return 15;
}

/** Return the ordered GAA pitch lines (Goalkeeper -> Full-Forward) for the given format. */
export function formationLines(format: number): PitchLineDef[] {
  const f = normaliseGaaFormat(format);
  if (f === 13) return SLOTS_13;
  if (f === 11) return SLOTS_11;
  if (f === 9) return SLOTS_9;
  return SLOTS_15;
}

/** Flat set of starting slot numbers for a formation (e.g. 1..15 for 15-a-side). */
export function startingSlotNumbers(format: number): number[] {
  return formationLines(format).flatMap((l) => l.slots.map((s) => s.slot));
}

/** First jersey number used for the substitutes bench (16 for 15/13/11-a-side, 10 for 9-a-side). */
export function firstSubSlotNumber(format: number): number {
  return normaliseGaaFormat(format) === 9 ? 10 : 16;
}

export function gaaTotalPoints(goals: number | null | undefined, points: number | null | undefined): number | null {
  if (goals == null && points == null) return null;
  const g = Math.max(0, Math.floor(goals ?? 0));
  const p = Math.max(0, Math.floor(points ?? 0));
  return g * 3 + p;
}

/** Format GAA scoreline: "2-14" (or "2-14 (20)" when `withTotal` is true). */
export function formatGaaScore(
  goals: number | null | undefined,
  points: number | null | undefined,
  withTotal = false,
): string | null {
  if (goals == null && points == null) return null;
  const g = Math.max(0, Math.floor(goals ?? 0));
  const p = Math.max(0, Math.floor(points ?? 0));
  const pStr = p < 10 ? `0${p}` : String(p);
  const base = `${g}-${pStr}`;
  return withTotal ? `${base} (${g * 3 + p})` : base;
}

export function gaaMatchOutcome(input: {
  ourGoals: number | null;
  ourPoints: number | null;
  oppGoals: number | null;
  oppPoints: number | null;
}): "win" | "draw" | "loss" | null {
  const ours = gaaTotalPoints(input.ourGoals, input.ourPoints);
  const theirs = gaaTotalPoints(input.oppGoals, input.oppPoints);
  if (ours === null || theirs === null) return null;
  if (ours > theirs) return "win";
  if (ours < theirs) return "loss";
  return "draw";
}

/** Build a clean Google Maps link from explicit URL, Eircode, or venue name + address. */
export function venueMapsHref(input: {
  venueMapsUrl?: string | null;
  venueEircode?: string | null;
  venueName?: string | null;
  venueAddress?: string | null;
}): string | null {
  const explicit = input.venueMapsUrl?.trim();
  if (explicit && /^https?:\/\//i.test(explicit)) return explicit;
  const query =
    input.venueEircode?.trim() ||
    [input.venueName?.trim(), input.venueAddress?.trim()].filter(Boolean).join(", ");
  if (!query) return null;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}
