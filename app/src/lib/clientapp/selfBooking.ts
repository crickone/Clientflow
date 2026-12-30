import "server-only";

import { and, eq } from "drizzle-orm";

import { bookAppointment } from "@/lib/appointments/book";
import { db } from "@/lib/db";
import { packages } from "@/lib/db/schema";
import { runWithTenant } from "@/lib/db/tenant";
import { getTenantLocale, getTenantLocaleFor } from "@/lib/locale/regionStore";
import { bookedByPackage, usablePackages } from "@/lib/packageBalance";
import { packageRefusal, sessionsLeft, usableOn } from "@/lib/packageBalanceModel";
import {
  computeSelfBookSlots,
  findActiveTherapy,
  validateSelfBookDate,
  validateSelfBookTime,
  type SelfBookTherapy,
} from "@/lib/scheduling/selfBookSlots";
import { listClientGymPackages } from "@/lib/sessionPackages";
import {
  getFeatureFlagsForTenant,
  getSchedulingModeForTenant,
  getVenueTypeForTenant,
} from "@/lib/settings";
import type { MemberPackageSummary } from "./biometricCoach";
import {
  resolveClientAppCapabilities,
  type ClientAppCapabilities,
} from "./capabilities";

/**
 * Unified Client App credit standing and 1:1 self-booking seam.
 *
 * Every member-app surface (Clinic Home, Recovery Suite, Home biometric cues,
 * Plan & Credits page, Member Concierge, and `/api/app/appointments*`) reads
 * prepaid credit standing and executes 1:1 self-booking through this module so:
 *  - held upcoming bookings (`bookedByPackage`) and `expiryDate` (`usableOn`)
 *    are enforced identically everywhere;
 *  - multi-pack self-bookings automatically fall back from an expired or
 *    fully-held pack to the earliest-expiring usable pack for that therapy;
 *  - `canSelfBookAppointments` (`hasAppointments` + `calendar` module) and
 *    `Tenant locale` timezone rules are enforced uniformly.
 */

export interface TherapyBundleStanding {
  id: number;
  name: string;
  therapyId: number;
  totalSessions: number;
  sessionsUsed: number;
  /** Sessions currently held on upcoming `scheduled` / `confirmed` bookings. */
  booked: number;
  /** True remaining bookable sessions: max(0, total - used - booked). */
  available: number;
  expiryDate: string;
  purchaseDate: string;
  expired: boolean;
  /** True when the bundle is not expired on `asOfDate` and has >= 1 unbooked session left. */
  bookable: boolean;
  isUnused: boolean;
}

export interface GymPackStanding {
  id: number;
  name: string;
  totalSessions: number;
  sessionsUsed: number;
  remaining: number;
  unlimited: boolean;
  expiryDate: string | null;
  expired: boolean;
  bookable: boolean;
  isUnused: boolean;
}

export interface ClientCreditStanding {
  asOfDate: string;
  /** All active therapy bundles (including held-out or expired rows for transparent display on Plan & Credits). */
  bundles: TherapyBundleStanding[];
  /** Only currently bookable therapy bundles, sorted earliest expiry first. */
  bookableBundles: TherapyBundleStanding[];
  /** Active gym/class credit packs, sorted earliest expiry first. */
  gymPacks: GymPackStanding[];
  /** Bookable-only summary shaped for Biometric Coach and Member Concierge. */
  coachPackages: MemberPackageSummary[];
}

export function getTenantClientAppCapabilities(tenantId: number): ClientAppCapabilities {
  return resolveClientAppCapabilities({
    venueType: getVenueTypeForTenant(tenantId),
    schedulingMode: getSchedulingModeForTenant(tenantId),
    flags: getFeatureFlagsForTenant(tenantId),
  });
}

function compareExpiryAsc(a: string | null, b: string | null): number {
  const ea = a && a.trim() ? a : "9999-12-31";
  const eb = b && b.trim() ? b : "9999-12-31";
  return ea.localeCompare(eb);
}

/**
 * Resolve the member's authoritative prepaid credit standing on `asOfDate`
 * (defaults to today in the tenant's configured timezone).
 */
export function clientCreditStanding(
  clientId: number,
  asOfDate?: string,
): ClientCreditStanding {
  const today = asOfDate ?? getTenantLocale().todayIso();

  const bundleRows = db
    .select()
    .from(packages)
    .where(and(eq(packages.clientId, clientId), eq(packages.isActive, true)))
    .all();

  const heldMap = bookedByPackage(bundleRows.map((b) => b.id));

  const bundles: TherapyBundleStanding[] = bundleRows
    .map((b) => {
      const booked = heldMap.get(b.id) ?? 0;
      const available = sessionsLeft(b, booked);
      const expired = !usableOn(b.expiryDate, today);
      const bookable = !expired && available > 0;
      return {
        id: b.id,
        name: b.packageName,
        therapyId: b.therapyId,
        totalSessions: b.totalSessions,
        sessionsUsed: b.sessionsUsed,
        booked,
        available,
        expiryDate: b.expiryDate,
        purchaseDate: b.purchaseDate,
        expired,
        bookable,
        isUnused: bookable && b.sessionsUsed === 0 && booked === 0,
      };
    })
    .sort((a, b) => {
      if (a.bookable !== b.bookable) return a.bookable ? -1 : 1;
      const exp = compareExpiryAsc(a.expiryDate, b.expiryDate);
      if (exp !== 0) return exp;
      return b.id - a.id;
    });

  const bookableBundles = bundles.filter((b) => b.bookable);

  const gymPacks: GymPackStanding[] = listClientGymPackages(clientId)
    .filter((p) => p.status === "active")
    .map((p) => {
      const remaining = p.unlimitedSessions ? 0 : Math.max(0, p.sessionsTotal - p.sessionsUsed);
      const expired = Boolean(p.endDate && p.endDate < today);
      const bookable = !expired && (p.unlimitedSessions || remaining > 0);
      return {
        id: p.id,
        name: p.packageName,
        totalSessions: p.sessionsTotal,
        sessionsUsed: p.sessionsUsed,
        remaining,
        unlimited: p.unlimitedSessions,
        expiryDate: p.endDate ?? null,
        expired,
        bookable,
        isUnused: bookable && !p.unlimitedSessions && p.sessionsUsed === 0,
      };
    })
    .sort((a, b) => {
      if (a.bookable !== b.bookable) return a.bookable ? -1 : 1;
      return compareExpiryAsc(a.expiryDate, b.expiryDate);
    });

  const coachPackages: MemberPackageSummary[] = bookableBundles.map((b) => ({
    id: b.id,
    name: b.name,
    remainingSessions: b.available,
    totalSessions: b.totalSessions,
    expiryDate: b.expiryDate,
  }));

  return {
    asOfDate: today,
    bundles,
    bookableBundles,
    gymPacks,
    coachPackages,
  };
}

export type ResolvePackageResult =
  | { ok: true; packageId: number }
  | { ok: false; status: number; error: string };

/**
 * Pick the best usable therapy package for `(clientId, therapyId, date)`.
 *
 * - Validates ownership & therapy match if `requestedPackageId` is provided.
 * - Uses `requestedPackageId` when usable on `date` (not expired, unheld session left).
 * - Otherwise automatically falls back to the earliest-expiring usable pack for
 *   that therapy on `date` so multi-pack members never hit false 409s when Pack A
 *   expires before `date` or is already held on upcoming visits.
 * - Returns a clear 409 refusal if no usable pack exists for `date`.
 */
export function selectUsablePackageForDate(
  clientId: number,
  therapyId: number,
  date: string,
  requestedPackageId?: number | null,
): ResolvePackageResult {
  const tl = getTenantLocale();
  const usable = usablePackages(clientId, date, therapyId).sort(
    (a, b) => compareExpiryAsc(a.expiryDate, b.expiryDate) || b.id - a.id,
  );

  if (requestedPackageId != null) {
    if (!Number.isInteger(requestedPackageId) || requestedPackageId <= 0) {
      return { ok: false, status: 400, error: "Invalid session credit pack." };
    }
    const requested = db
      .select()
      .from(packages)
      .where(and(eq(packages.id, requestedPackageId), eq(packages.clientId, clientId)))
      .get();

    if (!requested || requested.therapyId !== therapyId) {
      return {
        ok: false,
        status: 400,
        error: "That session credit pack does not match this treatment.",
      };
    }

    if (usable.some((u) => u.id === requested.id)) {
      return { ok: true, packageId: requested.id };
    }

    // Requested pack is expired on `date`, inactive, or fully held: fall back to any other usable pack.
    if (usable.length > 0) {
      return { ok: true, packageId: usable[0]!.id };
    }

    const held = bookedByPackage([requested.id]).get(requested.id) ?? 0;
    const reason =
      packageRefusal(requested, held, date, (iso) => tl.formatShortDay(iso)) ??
      "You have no available session credits for this treatment on that date.";
    return { ok: false, status: 409, error: reason };
  }

  if (usable.length > 0) {
    return { ok: true, packageId: usable[0]!.id };
  }

  return {
    ok: false,
    status: 409,
    error: "You have no available session credits for this treatment on that date.",
  };
}

export type MemberSelfBookSlotsResult =
  | {
      ok: true;
      date: string;
      closed: boolean;
      open: string;
      close: string;
      slots: string[];
      therapy: {
        id: number;
        name: string;
        durationMinutes: number;
        priceEur: number;
      };
    }
  | { ok: false; status: number; error: string };

export function getMemberSelfBookSlots(input: {
  tenantId: number;
  date: string;
  therapyId: number;
}): MemberSelfBookSlotsResult {
  const caps = getTenantClientAppCapabilities(input.tenantId);
  if (!caps.canSelfBookAppointments) {
    return {
      ok: false,
      status: 404,
      error: "1-to-1 appointment booking is not enabled for this venue.",
    };
  }

  return runWithTenant(input.tenantId, () => {
    const tl = getTenantLocaleFor(input.tenantId);
    const dateCheck = validateSelfBookDate(input.date, tl.timeZone);
    if (!dateCheck.ok) {
      return { ok: false as const, status: 400, error: dateCheck.error };
    }

    const therapy: SelfBookTherapy | null = findActiveTherapy(input.therapyId);
    if (!therapy) {
      return { ok: false as const, status: 404, error: "Select an available treatment." };
    }

    const result = computeSelfBookSlots(input.date, therapy, tl.timeZone);
    return {
      ok: true as const,
      ...result,
      therapy: {
        id: therapy.id,
        name: therapy.name,
        durationMinutes: therapy.durationMinutes,
        priceEur: therapy.priceEur,
      },
    };
  });
}

export type MemberBookAppointmentResult =
  | {
      ok: true;
      id: number;
      date: string;
      startTime: string;
      endTime: string;
      therapyName: string;
      paidWithCredit: boolean;
      packageId: number | null;
    }
  | { ok: false; status: number; error: string };

export async function bookMemberAppointment(input: {
  tenantId: number;
  clientId: number;
  therapyId: number;
  date: string;
  startTime: string;
  useCredit?: boolean;
  packageId?: number | null;
  notes?: string | null;
}): Promise<MemberBookAppointmentResult> {
  const caps = getTenantClientAppCapabilities(input.tenantId);
  if (!caps.canSelfBookAppointments) {
    return {
      ok: false,
      status: 404,
      error: "1-to-1 appointment booking is not enabled for this venue.",
    };
  }

  return runWithTenant(input.tenantId, async () => {
    const tl = getTenantLocaleFor(input.tenantId);
    const date = input.date.trim();
    const startTime = input.startTime.trim();
    const notes = input.notes?.trim().slice(0, 300) || null;

    const dateCheck = validateSelfBookDate(date, tl.timeZone);
    if (!dateCheck.ok) {
      return { ok: false as const, status: 400, error: dateCheck.error };
    }
    const timeCheck = validateSelfBookTime(date, startTime, tl.timeZone);
    if (!timeCheck.ok) {
      return { ok: false as const, status: 400, error: timeCheck.error };
    }

    const therapy = findActiveTherapy(input.therapyId);
    if (!therapy) {
      return { ok: false as const, status: 404, error: "Treatment not found." };
    }

    const requestedPkgId =
      input.packageId != null && Number.isFinite(Number(input.packageId))
        ? Number(input.packageId)
        : null;
    const wantsCredit = input.useCredit !== false && (requestedPkgId !== null || input.useCredit === true);

    let resolvedPackageId: number | null = null;
    if (wantsCredit) {
      const picked = selectUsablePackageForDate(
        input.clientId,
        therapy.id,
        date,
        requestedPkgId,
      );
      if (!picked.ok) {
        return { ok: false as const, status: picked.status, error: picked.error };
      }
      resolvedPackageId = picked.packageId;
    }

    const booked = await bookAppointment({
      clientId: input.clientId,
      date,
      startTime,
      durationMinutes: therapy.durationMinutes,
      therapyIds: [therapy.id],
      totalPriceEur: therapy.priceEur,
      paymentMethod: resolvedPackageId ? "package" : "unpaid",
      packageId: resolvedPackageId,
      notes,
      status: "scheduled",
      override: false,
      enforceGrid: true,
    });

    if (!booked.ok) {
      return { ok: false as const, status: booked.status, error: booked.error };
    }

    return {
      ok: true as const,
      id: booked.id,
      date,
      startTime,
      endTime: booked.endTime,
      therapyName: therapy.name,
      paidWithCredit: Boolean(resolvedPackageId),
      packageId: resolvedPackageId,
    };
  });
}
