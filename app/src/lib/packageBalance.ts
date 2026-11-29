import "server-only";

import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";

import { db } from "@/lib/db";
import { appointments, packages, payments } from "@/lib/db/schema";
import { sessionsLeft, usableOn } from "@/lib/packageBalanceModel";

/**
 * Sessions booked on each package that haven't happened yet (scheduled or
 * confirmed). A booking paid by package writes a payment row carrying the
 * package id; the session only counts as used when it is completed.
 */
export function bookedByPackage(packageIds: number[], excludeAppointmentId?: number): Map<number, number> {
  const out = new Map<number, number>();
  if (packageIds.length === 0) return out;
  const rows = db
    .select({ packageId: payments.packageId, appointmentId: payments.appointmentId })
    .from(payments)
    .innerJoin(appointments, eq(appointments.id, payments.appointmentId))
    .where(and(inArray(payments.packageId, packageIds), isNotNull(payments.appointmentId), inArray(appointments.status, ["scheduled", "confirmed"])))
    .all();
  const seen = new Set<string>();
  for (const r of rows) {
    if (r.packageId == null || r.appointmentId === excludeAppointmentId) continue;
    const key = `${r.packageId}:${r.appointmentId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.set(r.packageId, (out.get(r.packageId) ?? 0) + 1);
  }
  return out;
}

/**
 * The client's prepaid packages that can pay for a booking on `date`
 * (YYYY-MM-DD): active, not expired by then, and with a session left once
 * the sessions already booked on them are held. Newest purchase first. Each
 * row carries `booked` and `available`. The booking screen's list
 * (GET /api/packages) and Adonis's create_appointment both read this.
 */
export function usablePackages(clientId: number, date: string, therapyId?: number) {
  const where = [eq(packages.clientId, clientId), eq(packages.isActive, true)];
  if (therapyId) where.push(eq(packages.therapyId, therapyId));
  const rows = db.select().from(packages).where(and(...where)).orderBy(desc(packages.purchaseDate)).all();
  const booked = bookedByPackage(rows.map((r) => r.id));
  return rows
    .filter((r) => r.isActive !== false && usableOn(r.expiryDate, date))
    .map((r) => ({ ...r, booked: booked.get(r.id) ?? 0, available: sessionsLeft(r, booked.get(r.id) ?? 0) }))
    .filter((r) => r.available > 0);
}
