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
