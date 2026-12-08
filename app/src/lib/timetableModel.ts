// Class visibility, as the timetable form labels it (pure, no db):
//   "public"   Public - anyone can book
//   "clients"  All clients
//   "private"  Just me (internal)
//
// Members see and book classes in the member app (/app), which already needs
// an active membership to book. There is no public class listing outside the
// member app today, so "public" and "clients" behave the same there: listed
// and bookable. "private" is staff only: not listed to members and not
// bookable by them. Staff can still put a member into a private class from
// the timetable.

export type ClassVisibility = "public" | "clients" | "private";

export function memberCanSeeClass(visibility: string): boolean {
  return visibility !== "private";
}

// ── date/time helpers (local, string-based YYYY-MM-DD / HH:mm) ────────────────

const pad = (n: number) => String(n).padStart(2, "0");

export function toIso(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export function todayIso(): string {
  return toIso(new Date());
}
function parseIso(iso: string): Date {
  return new Date(`${iso}T00:00:00`);
}
export function addDaysIso(iso: string, n: number): string {
  const d = parseIso(iso);
  d.setDate(d.getDate() + n);
  return toIso(d);
}
export function dowOf(iso: string): number {
  return parseIso(iso).getDay(); // 0=Sun ... 6=Sat
}
/** The Monday on/before the given date (matches the Appointments calendar). */
export function weekStartMonday(iso: string): string {
  const d = parseIso(iso);
  const diff = (d.getDay() + 6) % 7; // days since Monday (Sun=6 ... Sat=5)
  d.setDate(d.getDate() - diff);
  return toIso(d);
}
export function weekDates(weekStartIso: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDaysIso(weekStartIso, i));
}
export function addMinutesToTime(hm: string, minutes: number): string {
  const [h, m] = hm.split(":").map(Number);
  const total = h * 60 + m + minutes;
  const wrapped = ((total % (24 * 60)) + 24 * 60) % (24 * 60);
  return `${pad(Math.floor(wrapped / 60))}:${pad(wrapped % 60)}`;
}
