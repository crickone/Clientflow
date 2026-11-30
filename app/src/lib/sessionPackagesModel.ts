// Gym package credits, worked out from class bookings (D8). Pure: no db.
//
// A package's credits used = the client's booked or attended classes inside
// the package window, plus the manual adjustment staff make with +/- (stored
// in client_packages.sessions_used). When a client holds two packages, each
// booking goes to the oldest package whose window holds the class date and
// that still has a credit left. When every such package is full, the booking
// still counts against the oldest one (shown as over the limit).
//
// "Activate on first booking": the package waits, unactivated, until its
// first booking on or after its start date. That class date becomes the
// start, and the validity runs from there. A package that is waiting does
// not expire.
//
// Status is read, not stored: a package past its end date reads expired.
// A cancelled package takes no bookings.

import { addInterval, type Interval } from "@/lib/membershipsModel";

export type PackageStatus = "active" | "expired" | "cancelled";

export interface LedgerPackage {
  id: number;
  clientId: number;
  /** Stored status. */
  status: PackageStatus;
  startDate: string;
  endDate: string | null;
  /** Stored flag: false while an activate-on-first-booking package waits. */
  activated: boolean;
  sessionsTotal: number;
  unlimitedSessions: boolean;
  /** Stored sessions_used: the manual +/- adjustment. May be negative. */
  adjustment: number;
  /** The plan's validity, used to set the end date when a waiting package starts. Null keeps the stored span. */
  validity: { interval: Interval; count: number } | null;
}

export interface LedgerBooking {
  id: number;
  clientId: number;
  date: string;
  startTime: string;
  status: string;
}

export interface PackageUse {
  startDate: string;
  endDate: string | null;
  activated: boolean;
  /** Bookings counted against this package. */
  booked: number;
  /** booked + adjustment, never below 0. */
  sessionsUsed: number;
  status: PackageStatus;
  /** Ids of the bookings counted here, oldest first. */
  bookingIds: number[];
}

/** Bookings that use a credit. */
export function countsAsCredit(status: string): boolean {
  return status === "booked" || status === "attended";
}

function daysBetween(a: string, b: string) {
  return Math.round(
    (new Date(`${b}T00:00:00`).getTime() - new Date(`${a}T00:00:00`).getTime()) / 86400000,
  );
}

function shiftDays(iso: string, days: number) {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + days);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Read-time status: a stored-active package past its end date is expired. */
export function packageStatus(
  stored: PackageStatus,
  activated: boolean,
  endDate: string | null,
  today: string,
): PackageStatus {
  if (stored !== "active") return stored;
  if (activated && endDate && endDate < today) return "expired";
  return "active";
}

export function packageLedger(
  packages: LedgerPackage[],
  bookings: LedgerBooking[],
  today: string,
): Map<number, PackageUse> {
  type State = PackageUse & { pkg: LedgerPackage };
  const states: State[] = packages
    .slice()
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.id - b.id)
    .map((p) => ({
      pkg: p,
      startDate: p.startDate,
      endDate: p.endDate,
      activated: p.activated,
      booked: 0,
      sessionsUsed: 0,
      status: p.status,
      bookingIds: [],
    }));

  const byClient = new Map<number, State[]>();
  for (const s of states) {
    if (s.pkg.status === "cancelled") continue;
    const list = byClient.get(s.pkg.clientId) ?? [];
    list.push(s);
    byClient.set(s.pkg.clientId, list);
  }

  const ordered = bookings
    .filter((b) => countsAsCredit(b.status))
    .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime) || a.id - b.id);

  const covers = (s: State, date: string) =>
    date >= s.startDate && (!s.activated || s.endDate === null || date <= s.endDate);
  const hasRoom = (s: State) =>
    s.pkg.unlimitedSessions || s.pkg.adjustment + s.booked < s.pkg.sessionsTotal;

  for (const b of ordered) {
    const candidates = (byClient.get(b.clientId) ?? []).filter((s) => covers(s, b.date));
    if (candidates.length === 0) continue;
    const target = candidates.find(hasRoom) ?? candidates[0];
    if (!target.activated) {
      target.activated = true;
      if (target.pkg.endDate !== null) {
        target.endDate = target.pkg.validity
          ? addInterval(b.date, target.pkg.validity.interval, target.pkg.validity.count)
          : shiftDays(target.pkg.endDate, daysBetween(target.pkg.startDate, b.date));
      }
      target.startDate = b.date;
    }
    target.booked += 1;
    target.bookingIds.push(b.id);
  }

  const out = new Map<number, PackageUse>();
  for (const s of states) {
    const activated = s.activated;
    out.set(s.pkg.id, {
      startDate: s.startDate,
      endDate: activated ? s.endDate : null,
      activated,
      booked: s.booked,
      sessionsUsed: Math.max(0, s.booked + s.pkg.adjustment),
      status: packageStatus(s.pkg.status, activated, s.endDate, today),
      bookingIds: s.bookingIds,
    });
  }
  return out;
}

/**
 * The new stored adjustment after a +/- click: total used never goes below 0,
 * so the adjustment never goes below minus the bookings counted.
 */
export function nextAdjustment(adjustment: number, booked: number, delta: number): number {
  return Math.max(-booked, adjustment + delta);
}
