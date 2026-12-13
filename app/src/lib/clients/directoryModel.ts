/**
 * The Members (Clients) list, pure parts: which plan a person is on, the
 * Active / Lapsed / All filter, the column words for a gym or a clinic, and
 * the short date text in each cell. No DB, no server imports, so the rules
 * can be tested and used anywhere. The queries are in ./directory.ts.
 */
import type { Vocab, VenueType } from "@/lib/vocabulary";

/**
 * A plan ends "soon" within this many days of today: the same window as the
 * Plans expiring tile and the packages page's Expiring filter
 * (lib/queries listPackages "expiring").
 */
export const ENDING_SOON_DAYS = 30;

/** One plan a person holds now: an active/ending/frozen membership, or a package with sessions left. */
export interface PlanCandidate {
  kind: "membership" | "package";
  /** Row id, newest wins a tie. */
  id: number;
  name: string;
  /** Last day it can be used (YYYY-MM-DD), or null when it has no end. */
  endDate: string | null;
  /** Sessions still to book on a package; null for a membership or an unlimited package. */
  left: number | null;
  /** Explicit status when known on a membership ("active" | "ending" | "frozen"). */
  membershipStatus?: "active" | "ending" | "frozen";
  /** Resume date for a frozen membership (YYYY-MM-DD), when known. */
  resumesDate?: string | null;
}

export type PlanState = "active" | "ending" | "frozen";

export interface DirectoryPlan extends PlanCandidate {
  /** "frozen" for a paused membership; "ending" when ending or within ENDING_SOON_DAYS. */
  state: PlanState;
}

/** A class or an appointment, for Last attended and Next booking. */
export interface DirectoryVisit {
  kind: "class" | "appointment";
  /** Class session id, or appointment id. */
  id: number;
  date: string;
  /** "HH:mm". */
  time: string;
  /** The class name, or the treatments booked. Null when there is none. */
  name: string | null;
}

export interface DirectoryFacts {
  plan: DirectoryPlan | null;
  last: DirectoryVisit | null;
  next: DirectoryVisit | null;
}

export const NO_FACTS: DirectoryFacts = { plan: null, last: null, next: null };

/** Add days to a YYYY-MM-DD date. */
export function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function membershipStatusRank(s: PlanCandidate["membershipStatus"]): number {
  if (!s || s === "active") return 0;
  if (s === "ending") return 1;
  return 2; // frozen
}

/**
 * The plan the list shows for one person. A live membership comes first
 * (active -> ending -> frozen; newest wins a tie). Otherwise the package that
 * ends soonest, since that is the one to act on; packages with no end date
 * come last.
 */
export function pickPlan(candidates: readonly PlanCandidate[], todayIso: string): DirectoryPlan | null {
  if (candidates.length === 0) return null;
  const sorted = [...candidates].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "membership" ? -1 : 1;
    if (a.kind === "membership") {
      const rankDiff = membershipStatusRank(a.membershipStatus) - membershipStatusRank(b.membershipStatus);
      if (rankDiff !== 0) return rankDiff;
    }
    if (a.kind === "package" && a.endDate !== b.endDate) {
      if (a.endDate === null) return 1;
      if (b.endDate === null) return -1;
      return a.endDate < b.endDate ? -1 : 1;
    }
    return b.id - a.id;
  });
  const p = sorted[0];
  if (p.kind === "membership" && p.membershipStatus === "frozen") {
    return { ...p, state: "frozen" };
  }
  if (p.kind === "membership" && p.membershipStatus === "ending") {
    return { ...p, state: "ending" };
  }
  const soon = addDaysIso(todayIso, ENDING_SOON_DAYS);
  return { ...p, state: p.endDate !== null && p.endDate <= soon ? "ending" : "active" };
}

/** The list's filter chips. "inactive" is the older word for Lapsed and still works in links. */
export type DirectoryFilter = "active" | "at-risk" | "lapsed" | "all";

export function parseDirectoryFilter(v: string | undefined | null): DirectoryFilter {
  if (v === "active") return "active";
  if (v === "at-risk" || v === "at_risk") return "at-risk";
  if (v === "lapsed" || v === "inactive") return "lapsed";
  return "all";
}

/**
 * Active = the shared activity rule (lib/clientVisits activeClientIds: a
 * visit, booking, payment or live membership in the last 90 days). Lapsed is
 * everyone else. At-risk filters by the supplied churn-risk id set.
 */
export function filterByActivity<T extends { id: number }>(
  rows: readonly T[],
  activeIds: ReadonlySet<number>,
  filter: DirectoryFilter,
  atRiskIds?: ReadonlySet<number>,
): T[] {
  if (filter === "all") return [...rows];
  if (filter === "at-risk") {
    return atRiskIds ? rows.filter((r) => atRiskIds.has(r.id)) : [];
  }
  return rows.filter((r) => (filter === "active" ? activeIds.has(r.id) : !activeIds.has(r.id)));
}

export interface DirectoryLabels {
  /** Column heads. */
  person: string;
  plan: string;
  last: string;
  next: string;
  /** "No membership" / "No package". */
  noPlan: string;
  /** Last column when there is no visit. */
  never: string;
  /** Next column when nothing is booked. */
  noneBooked: string;
  /** Phone second line: "Attended" / "Visited", and the never case. */
  lastVerb: string;
  neverPhone: string;
}

/** Column words: Member, Membership, Last attended, Next booking on a gym; Client, Package, Last visit, Next appointment in a clinic. */
export function directoryLabels(venue: VenueType, vocab: Vocab): DirectoryLabels {
  const gym = venue === "gym";
  return {
    person: vocab.member,
    plan: vocab.plan,
    last: gym ? "Last attended" : "Last visit",
    next: `Next ${vocab.booking.toLowerCase()}`,
    noPlan: `No ${vocab.plan.toLowerCase()}`,
    never: "Never",
    noneBooked: "None booked",
    lastVerb: gym ? "Attended" : "Visited",
    neverPhone: gym ? "Never attended" : "Never visited",
  };
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Today", "Yesterday", "Tomorrow", "Sat 28 Nov", or "Sat 28 Nov 2025" for another year. */
export function dayLabel(dateIso: string, todayIso: string): string {
  if (dateIso === todayIso) return "Today";
  if (dateIso === addDaysIso(todayIso, -1)) return "Yesterday";
  if (dateIso === addDaysIso(todayIso, 1)) return "Tomorrow";
  const [y, m, d] = dateIso.split("-").map(Number);
  const wd = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  const base = `${wd} ${d} ${MONTHS[m - 1]}`;
  return dateIso.slice(0, 4) === todayIso.slice(0, 4) ? base : `${base} ${y}`;
}

/** Last attended: the time only when it was today ("Today, 07:00"), else the day ("Sat 28 Nov"). */
export function lastText(v: DirectoryVisit, todayIso: string): string {
  const day = dayLabel(v.date, todayIso);
  return v.date === todayIso ? `${day}, ${v.time.slice(0, 5)}` : day;
}

/** Next booking: always the day and the time ("Wed 9 Dec, 18:00", "Today, 09:30"). */
export function nextText(v: DirectoryVisit, todayIso: string): string {
  return `${dayLabel(v.date, todayIso)}, ${v.time.slice(0, 5)}`;
}

/** Phone second line: "Attended today, Strength", "Attended Sat 28 Nov", "Never attended". */
export function phoneLastLine(v: DirectoryVisit | null, todayIso: string, labels: DirectoryLabels): string {
  if (!v) return labels.neverPhone;
  const day = dayLabel(v.date, todayIso);
  const relative = day === "Today" || day === "Yesterday";
  const when = relative ? day.toLowerCase() : day;
  return `${labels.lastVerb} ${when}${relative && v.name ? `, ${v.name}` : ""}`;
}

/** "Ends Fri 4 Dec" for a plan ending soon, or "Frozen" / "Frozen · resumes ..." for a paused membership. */
export function endsText(plan: DirectoryPlan, todayIso: string): string | null {
  if (plan.state === "frozen") {
    if (plan.resumesDate) {
      const day = dayLabel(plan.resumesDate, todayIso);
      return `Frozen · resumes ${day === "Today" || day === "Tomorrow" ? day.toLowerCase() : day}`;
    }
    return "Frozen";
  }
  if (plan.state !== "ending") return null;
  if (!plan.endDate) return "Ending";
  const day = dayLabel(plan.endDate, todayIso);
  return `Ends ${day === "Today" || day === "Tomorrow" ? day.toLowerCase() : day}`;
}

/** "4 left" on a package with a fixed number of sessions. */
export function leftText(plan: DirectoryPlan): string | null {
  return plan.left === null ? null : `${plan.left} left`;
}

/** Phone first line, right side: the end date when ending, else sessions left, else the plan name. */
export function phonePlanText(plan: DirectoryPlan | null, todayIso: string, labels: DirectoryLabels): string {
  if (!plan) return labels.noPlan;
  return endsText(plan, todayIso) ?? leftText(plan) ?? plan.name;
}
