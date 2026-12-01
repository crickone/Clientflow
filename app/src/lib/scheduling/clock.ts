/**
 * PURE clock arithmetic for the diary: "HH:mm" and minutes from midnight.
 * No DB, no `server-only`. The one copy; @/lib/schedule and ./freeSlots
 * each used to carry their own.
 */

/** Minutes from midnight for "HH:mm". */
export function hmToMin(hm: string): number {
  const [h, m] = hm.split(":").map(Number);
  return h * 60 + m;
}

/** "HH:mm" for minutes from midnight (wraps at 24 hours). */
export function minToHm(mins: number): string {
  const h = Math.floor(mins / 60) % 24;
  const m = mins % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** 0 = Sunday .. 6 = Saturday for an ISO date, on the server's calendar as the opening hours always were. */
export function dayOfWeek(dateIso: string): number {
  return new Date(`${dateIso}T00:00:00`).getDay();
}
