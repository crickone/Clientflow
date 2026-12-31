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

/** Secondary plan filter: anyone with an active plan, without one, or expiring/low on credits. */
export type DirectoryPlanFilter = "all" | "has" | "none" | "ending";

export function parsePlanFilter(v: string | undefined | null): DirectoryPlanFilter {
  if (v === "has" || v === "none" || v === "ending") return v;
  return "all";
}

/** Secondary booking filter: has an upcoming booking or none booked. */
export type DirectoryBookingFilter = "all" | "upcoming" | "none";

export function parseBookingFilter(v: string | undefined | null): DirectoryBookingFilter {
  if (v === "upcoming" || v === "none") return v;
  return "all";
}

export type DirectorySortKey = "name" | "plan" | "last" | "next" | "risk";
export type DirectorySortDir = "asc" | "desc";

export function parseDirectorySort(v: string | undefined | null): DirectorySortKey | null {
  if (v === "name" || v === "plan" || v === "last" || v === "next" || v === "risk") return v;
  return null;
}

export function defaultSortDir(key: DirectorySortKey): DirectorySortDir {
  if (key === "last" || key === "risk") return "desc";
  return "asc";
}

export function parseSortDir(v: string | undefined | null, key: DirectorySortKey): DirectorySortDir {
  if (v === "asc" || v === "desc") return v;
  return defaultSortDir(key);
}

/** True when a plan is ending soon, frozen, or down to its last 2 sessions. */
export function isPlanEndingOrLow(plan: DirectoryPlan | null): boolean {
  if (!plan) return false;
  if (plan.state === "ending" || plan.state === "frozen") return true;
  return plan.left !== null && plan.left <= 2;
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

export interface DirectoryFacetOptions {
  plan?: DirectoryPlanFilter;
  planName?: string | null;
  booking?: DirectoryBookingFilter;
}

/** Filter a slice of clients by plan status, specific plan name, and upcoming booking status. */
export function filterByFacets<T extends { id: number }>(
  rows: readonly T[],
  facts: ReadonlyMap<number, DirectoryFacts>,
  opts: DirectoryFacetOptions,
): T[] {
  const planFilter = opts.plan ?? "all";
  const planName = (opts.planName ?? "").trim().toLowerCase();
  const bookingFilter = opts.booking ?? "all";

  if (planFilter === "all" && !planName && bookingFilter === "all") {
    return [...rows];
  }

  return rows.filter((r) => {
    const f = facts.get(r.id) ?? NO_FACTS;
    if (planFilter === "has" && !f.plan) return false;
    if (planFilter === "none" && f.plan !== null) return false;
    if (planFilter === "ending" && !isPlanEndingOrLow(f.plan)) return false;
    if (planName && (f.plan?.name.trim().toLowerCase() ?? "") !== planName) return false;
    if (bookingFilter === "upcoming" && !f.next) return false;
    if (bookingFilter === "none" && f.next !== null) return false;
    return true;
  });
}

export interface DirectoryFacetCounts {
  withPlan: number;
  withoutPlan: number;
  endingOrLow: number;
  booked: number;
  notBooked: number;
  planNames: Array<{ name: string; count: number }>;
}

/** Compute live pill counts and distinct active plan names for a slice of clients. */
export function countDirectoryFacets<T extends { id: number }>(
  rows: readonly T[],
  facts: ReadonlyMap<number, DirectoryFacts>,
): DirectoryFacetCounts {
  let withPlan = 0;
  let withoutPlan = 0;
  let endingOrLow = 0;
  let booked = 0;
  let notBooked = 0;
  const nameCounts = new Map<string, { display: string; count: number }>();

  for (const r of rows) {
    const f = facts.get(r.id) ?? NO_FACTS;
    if (f.plan) {
      withPlan++;
      if (isPlanEndingOrLow(f.plan)) endingOrLow++;
      const trimmed = f.plan.name.trim();
      const key = trimmed.toLowerCase();
      if (key) {
        const prev = nameCounts.get(key);
        if (prev) prev.count++;
        else nameCounts.set(key, { display: trimmed, count: 1 });
      }
    } else {
      withoutPlan++;
    }
    if (f.next) booked++;
    else notBooked++;
  }

  const planNames = [...nameCounts.values()]
    .sort((a, b) => b.count - a.count || a.display.localeCompare(b.display))
    .map((p) => ({ name: p.display, count: p.count }));

  return { withPlan, withoutPlan, endingOrLow, booked, notBooked, planNames };
}

/** Sort directory rows cleanly with null values always pushed to the bottom. */
export function sortDirectoryRows<T extends { id: number; firstName: string; lastName?: string | null }>(
  rows: readonly T[],
  facts: ReadonlyMap<number, DirectoryFacts>,
  riskScores: ReadonlyMap<number, number>,
  key: DirectorySortKey,
  dir: DirectorySortDir,
): T[] {
  const mult = dir === "asc" ? 1 : -1;
  const fullName = (r: T) => `${r.firstName} ${r.lastName ?? ""}`.trim().toLowerCase();
  const visitStamp = (v: DirectoryVisit | null) => (v ? `${v.date} ${v.time}` : null);

  return [...rows].sort((a, b) => {
    const fa = facts.get(a.id) ?? NO_FACTS;
    const fb = facts.get(b.id) ?? NO_FACTS;

    if (key === "name") {
      return fullName(a).localeCompare(fullName(b)) * mult;
    }
    if (key === "plan") {
      const pa = fa.plan;
      const pb = fb.plan;
      if (!pa && !pb) return fullName(a).localeCompare(fullName(b));
      if (!pa) return 1;
      if (!pb) return -1;
      const cmp = pa.name.localeCompare(pb.name);
      if (cmp !== 0) return cmp * mult;
      const la = pa.left ?? Number.POSITIVE_INFINITY;
      const lb = pb.left ?? Number.POSITIVE_INFINITY;
      if (la !== lb) return (la - lb) * mult;
      return fullName(a).localeCompare(fullName(b));
    }
    if (key === "last") {
      const sa = visitStamp(fa.last);
      const sb = visitStamp(fb.last);
      if (!sa && !sb) return fullName(a).localeCompare(fullName(b));
      if (!sa) return 1;
      if (!sb) return -1;
      const cmp = sa.localeCompare(sb);
      return cmp !== 0 ? cmp * mult : fullName(a).localeCompare(fullName(b));
    }
    if (key === "next") {
      const sa = visitStamp(fa.next);
      const sb = visitStamp(fb.next);
      if (!sa && !sb) return fullName(a).localeCompare(fullName(b));
      if (!sa) return 1;
      if (!sb) return -1;
      const cmp = sa.localeCompare(sb);
      return cmp !== 0 ? cmp * mult : fullName(a).localeCompare(fullName(b));
    }
    // risk
    const ra = riskScores.get(a.id) ?? 0;
    const rb = riskScores.get(b.id) ?? 0;
    if (ra !== rb) return (ra - rb) * mult;
    return fullName(a).localeCompare(fullName(b));
  });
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
  const gym = venue === "gym" || venue === "gaa_club";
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

/** "Today", "Yesterday", "Tomorrow", "Sat 28 Nov", or "Sat 28 Nov 2025" when more than 6 months away. */
export function dayLabel(dateIso: string, todayIso: string): string {
  if (dateIso === todayIso) return "Today";
  if (dateIso === addDaysIso(todayIso, -1)) return "Yesterday";
  if (dateIso === addDaysIso(todayIso, 1)) return "Tomorrow";
  const [y, m, d] = dateIso.split("-").map(Number);
  const [ty, tm, td] = todayIso.split("-").map(Number);
  const targetMs = Date.UTC(y, m - 1, d);
  const todayMs = Date.UTC(ty, tm - 1, td);
  const wd = WEEKDAYS[new Date(targetMs).getUTCDay()];
  const base = `${wd} ${d} ${MONTHS[m - 1]}`;
  const diffDays = Math.abs(Math.round((targetMs - todayMs) / 86_400_000));
  return dateIso.slice(0, 4) === todayIso.slice(0, 4) || diffDays <= 180 ? base : `${base} ${y}`;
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
