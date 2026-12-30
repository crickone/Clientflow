import { NextResponse, type NextRequest } from "next/server";

import { getCurrentClient } from "@/lib/clientAuth";
import { getMemberSelfBookSlots } from "@/lib/clientapp/selfBooking";

export const dynamic = "force-dynamic";

/**
 * GET /api/app/appointments/free-slots?date=YYYY-MM-DD&therapyId=N
 *
 * Member-facing live 1:1 clinic availability delegated through
 * `getMemberSelfBookSlots` (`Client self-booking & credits`).
 */
export async function GET(req: NextRequest) {
  const current = getCurrentClient();
  if (!current) {
    return NextResponse.json({ ok: false, error: "Sign in to view available times." }, { status: 401 });
  }

  const sp = req.nextUrl.searchParams;
  const result = getMemberSelfBookSlots({
    tenantId: current.tenantId,
    date: (sp.get("date") ?? "").trim(),
    therapyId: Number(sp.get("therapyId") ?? ""),
  });

  if (!result.ok) {
    return NextResponse.json({ ok: false, error: result.error }, { status: result.status });
  }

  return NextResponse.json(result);
}
