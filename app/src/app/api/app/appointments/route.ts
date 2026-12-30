import { revalidatePath } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";

import { getCurrentClient } from "@/lib/clientAuth";
import { bookMemberAppointment } from "@/lib/clientapp/selfBooking";

export const dynamic = "force-dynamic";

/**
 * POST /api/app/appointments
 *
 * Authenticated 1:1 self-booking for `/app` clinic and hybrid members.
 * Delegates strictly through `bookMemberAppointment` (`Client self-booking &
 * credits`), which enforces capability guards, tenant-local date/time rules,
 * `packageBalance` holds/expiry with multi-pack fallback, `Booking rules`,
 * `Appointment lifecycle`, and `Appointment notifications`.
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

  const result = await bookMemberAppointment({
    tenantId: current.tenantId,
    clientId: current.clientId,
    therapyId: Number(body?.therapyId ?? 0),
    date: String(body?.date ?? ""),
    startTime: String(body?.startTime ?? ""),
    useCredit: body?.useCredit,
    packageId: body?.packageId ?? null,
    notes: body?.notes ?? null,
  });

  if (!result.ok) {
    return NextResponse.json({ ok: false, error: result.error }, { status: result.status });
  }

  revalidatePath("/app");
  revalidatePath("/app/recovery");
  revalidatePath("/app/membership");
  revalidatePath("/calendar");
  revalidatePath("/appointments");

  return NextResponse.json({
    ok: true,
    id: result.id,
    date: result.date,
    startTime: result.startTime,
    endTime: result.endTime,
    therapyName: result.therapyName,
    paidWithCredit: result.paidWithCredit,
  });
}
