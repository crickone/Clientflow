import { NextResponse, type NextRequest } from "next/server";

import { getCurrentClient } from "@/lib/clientAuth";
import { runWithTenant } from "@/lib/db/tenant";
import {
  computeSelfBookSlots,
  findActiveTherapy,
  validateSelfBookDate,
} from "@/lib/scheduling/selfBookSlots";

export const dynamic = "force-dynamic";

/**
 * GET /api/app/appointments/free-slots?date=YYYY-MM-DD&therapyId=N
 *
 * Member-facing live 1:1 clinic availability using the exact same Booking Rules
 * engine (`offer(dayPlan(date))`) as front-desk staff and Voice AI.
 */
export async function GET(req: NextRequest) {
  const current = getCurrentClient();
  if (!current) {
    return NextResponse.json({ ok: false, error: "Sign in to view available times." }, { status: 401 });
  }

  const sp = req.nextUrl.searchParams;
  const date = (sp.get("date") ?? "").trim();
  const therapyId = Number(sp.get("therapyId") ?? "");

  const dateCheck = validateSelfBookDate(date);
  if (!dateCheck.ok) {
    return NextResponse.json({ ok: false, error: dateCheck.error }, { status: 400 });
  }

  return runWithTenant(current.tenantId, () => {
    const therapy = findActiveTherapy(therapyId);
    if (!therapy) {
      return NextResponse.json({ ok: false, error: "Select an available treatment." }, { status: 404 });
    }

    const result = computeSelfBookSlots(date, therapy);
    return NextResponse.json({
      ok: true,
      ...result,
      therapy: {
        id: therapy.id,
        name: therapy.name,
        durationMinutes: therapy.durationMinutes,
        priceEur: therapy.priceEur,
      },
    });
  });
}
