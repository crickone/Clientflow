import { revalidatePath } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";

import { bookAppointment } from "@/lib/appointments/book";
import { getCurrentClient } from "@/lib/clientAuth";
import { db } from "@/lib/db";
import { packages } from "@/lib/db/schema";
import { runWithTenant } from "@/lib/db/tenant";
import {
  findActiveTherapy,
  validateSelfBookDate,
  validateSelfBookTime,
} from "@/lib/scheduling/selfBookSlots";

export const dynamic = "force-dynamic";

/**
 * POST /api/app/appointments
 *
 * Authenticated 1:1 self-booking for `/app` clinic members.
 * Enforces the full Booking Rules engine (hardware concurrency, therapist
 * staffing, opening hours, turnaround buffers, start grid) and supports
 * redeeming an existing prepaid therapy credit pack or paying at the clinic.
 */
export async function POST(req: NextRequest) {
  const current = getCurrentClient();
  if (!current) {
    return NextResponse.json({ ok: false, error: "Sign in to book a session." }, { status: 401 });
  }

  const body = (await req.json().catch(() => null)) as {
    therapyId?: number;
    date?: string;
    startTime?: string;
    useCredit?: boolean;
    packageId?: number | null;
    notes?: string;
  } | null;

  const therapyId = Number(body?.therapyId ?? 0);
  const date = String(body?.date ?? "").trim();
  const startTime = String(body?.startTime ?? "").trim();
  const notes = String(body?.notes ?? "").trim().slice(0, 300) || null;

  const dateCheck = validateSelfBookDate(date);
  if (!dateCheck.ok) {
    return NextResponse.json({ ok: false, error: dateCheck.error }, { status: 400 });
  }
  const timeCheck = validateSelfBookTime(date, startTime);
  if (!timeCheck.ok) {
    return NextResponse.json({ ok: false, error: timeCheck.error }, { status: 400 });
  }

  return runWithTenant(current.tenantId, async () => {
    const therapy = findActiveTherapy(therapyId);
    if (!therapy) {
      return NextResponse.json({ ok: false, error: "Treatment not found." }, { status: 404 });
    }

    let resolvedPackageId: number | null = null;
    const requestedPkgId = body?.packageId ? Number(body.packageId) : null;
    const wantsCredit = body?.useCredit !== false && (requestedPkgId !== null || body?.useCredit === true);

    if (wantsCredit) {
      if (requestedPkgId && Number.isInteger(requestedPkgId) && requestedPkgId > 0) {
        const pkg = db
          .select()
          .from(packages)
          .where(
            and(
              eq(packages.id, requestedPkgId),
              eq(packages.clientId, current.clientId),
              eq(packages.isActive, true),
            ),
          )
          .get();
        if (!pkg || pkg.therapyId !== therapy.id) {
          return NextResponse.json(
            { ok: false, error: "That session credit pack does not match this treatment." },
            { status: 400 },
          );
        }
        resolvedPackageId = pkg.id;
      } else {
        const matching = db
          .select()
          .from(packages)
          .where(
            and(
              eq(packages.clientId, current.clientId),
              eq(packages.therapyId, therapy.id),
              eq(packages.isActive, true),
            ),
          )
          .all()
          .find((p) => p.totalSessions - p.sessionsUsed > 0);
        if (matching) resolvedPackageId = matching.id;
      }
    }

    const booked = await bookAppointment({
      clientId: current.clientId,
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
      return NextResponse.json({ ok: false, error: booked.error }, { status: booked.status });
    }

    revalidatePath("/app");
    revalidatePath("/app/membership");
    revalidatePath("/calendar");
    revalidatePath("/appointments");

    return NextResponse.json({
      ok: true,
      id: booked.id,
      date,
      startTime,
      endTime: booked.endTime,
      therapyName: therapy.name,
      paidWithCredit: Boolean(resolvedPackageId),
    });
  });
}
