import "server-only";

import { and, asc, eq, gte, inArray } from "drizzle-orm";

import { db } from "@/lib/db";
import { appointments, packages, therapies } from "@/lib/db/schema";
import { getBusinessProfileForTenant } from "@/lib/businessProfile";
import { listClientGymPackages } from "@/lib/sessionPackages";
import { todayIso } from "@/lib/timetable";
import { resolveTherapyPhoto } from "./heroCover";
import {
  buildClinicHomeModel,
  type ClinicCreditsSummary,
  type ClinicMassageBundleCard,
  type ClinicTherapyCardItem,
  type RawClinicPackage,
} from "./clinicHomeModel";
import type { GroupName } from "@/lib/booking/treatmentGroups";

export interface ClinicUpcomingAppointment {
  id: number;
  date: string;
  startTime: string;
  endTime: string;
  status: string;
  therapyNames: string[];
}

export interface ClinicHomePayload {
  credits: ClinicCreditsSummary;
  therapies: ClinicTherapyCardItem[];
  massageBundle: ClinicMassageBundleCard | null;
  groups: GroupName[];
  nextAppointment: ClinicUpcomingAppointment | null;
  upcomingCount: number;
  phone: string | null;
}

function parseIds(raw: string | null): number[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.map(Number).filter((n) => Number.isFinite(n)) : [];
  } catch {
    return [];
  }
}

/**
 * Loads all Health & Wellness Clinic Home data for the signed-in member:
 * active therapies with verified equipment photos, open/unused credit packages,
 * and upcoming 1:1 appointments.
 */
export function loadClinicHomeData(tenantId: number, clientId: number): ClinicHomePayload {
  const therapyRows = db
    .select({
      id: therapies.id,
      name: therapies.name,
      colourHex: therapies.colourHex,
      defaultDurationMinutes: therapies.defaultDurationMinutes,
      defaultPriceEur: therapies.defaultPriceEur,
      description: therapies.description,
    })
    .from(therapies)
    .where(eq(therapies.isActive, true))
    .orderBy(asc(therapies.id))
    .all();

  const therapyNameById = new Map(therapyRows.map((t) => [t.id, t.name]));

  const bundleRows = db
    .select()
    .from(packages)
    .where(and(eq(packages.clientId, clientId), eq(packages.isActive, true)))
    .all();

  const creditPacks = listClientGymPackages(clientId).filter((p) => p.status === "active");

  const rawPackages: RawClinicPackage[] = [
    ...bundleRows.map((b) => ({
      id: `bundle-${b.id}`,
      kind: "therapy" as const,
      name: b.packageName,
      therapyId: b.therapyId,
      therapyName: therapyNameById.get(b.therapyId) ?? null,
      totalSessions: b.totalSessions,
      sessionsUsed: b.sessionsUsed,
      unlimitedSessions: false,
      expiryDate: b.expiryDate ?? null,
    })),
    ...creditPacks.map((p) => ({
      id: `pack-${p.id}`,
      kind: "pack" as const,
      name: p.packageName,
      therapyId: null,
      therapyName: null,
      totalSessions: p.sessionsTotal,
      sessionsUsed: p.sessionsUsed,
      unlimitedSessions: p.unlimitedSessions,
      expiryDate: p.endDate ?? null,
    })),
  ];

  const today = todayIso();
  const upcomingAppts = db
    .select({
      id: appointments.id,
      date: appointments.date,
      startTime: appointments.startTime,
      endTime: appointments.endTime,
      status: appointments.status,
      therapyIds: appointments.therapyIds,
    })
    .from(appointments)
    .where(
      and(
        eq(appointments.clientId, clientId),
        gte(appointments.date, today),
        inArray(appointments.status, ["scheduled", "confirmed"]),
      ),
    )
    .orderBy(asc(appointments.date), asc(appointments.startTime))
    .all();

  const first = upcomingAppts[0] ?? null;
  const nextAppointment: ClinicUpcomingAppointment | null = first
    ? {
        id: first.id,
        date: first.date,
        startTime: first.startTime,
        endTime: first.endTime,
        status: first.status,
        therapyNames: parseIds(first.therapyIds)
          .map((id) => therapyNameById.get(id))
          .filter((n): n is string => Boolean(n)),
      }
    : null;

  const profile = getBusinessProfileForTenant(tenantId);
  const phone = profile.phone?.trim() || null;
  const bookingUrl = profile.signupUrl?.trim() || null;

  const built = buildClinicHomeModel({
    therapies: therapyRows,
    packages: rawPackages,
    photoFor: (name) => resolveTherapyPhoto(tenantId, name),
    phone,
    bookingUrl,
  });

  return {
    ...built,
    nextAppointment,
    upcomingCount: upcomingAppts.length,
    phone,
  };
}
