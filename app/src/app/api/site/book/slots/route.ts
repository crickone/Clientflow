import { NextResponse, type NextRequest } from "next/server";

import { resolvePublicSite } from "@/lib/cms/resolveHost";
import { siteRequestHost } from "@/lib/cms/requestHost";
import { runWithTenant } from "@/lib/db/tenant";
import { clientIp, rateLimit } from "@/lib/rateLimit";
import {
  computeSelfBookSlots,
  findActiveTherapy,
  validateSelfBookDate,
} from "@/lib/scheduling/selfBookSlots";
import { getSchedulingMode } from "@/lib/settings";
import { hasAppointments } from "@/lib/scheduling/mode";

export const dynamic = "force-dynamic";

/**
 * GET /api/site/book/slots?site=<slug>&date=YYYY-MM-DD&therapyId=N
 *
 * Public clinic 1:1 availability for the clinic's own `/book` page and embed.
 * Strictly read-only, rate-limited, and tenant-resolved via host/slug.
 */
export async function GET(req: NextRequest) {
  const rl = rateLimit(`site-book-slots:${clientIp(req)}`, 90, 60_000);
  if (!rl.ok) {
    return NextResponse.json({ ok: false, error: "Too many requests. Please try again shortly." }, { status: 429 });
  }

  const sp = req.nextUrl.searchParams;
  const date = (sp.get("date") ?? "").trim();
  const therapyId = Number(sp.get("therapyId") ?? "");
  const siteParam = (sp.get("site") ?? "").trim() || undefined;

  const resolved = resolvePublicSite({ host: siteRequestHost(), siteParam });
  if (!resolved) {
    return NextResponse.json({ ok: false, error: "Clinic booking page not found." }, { status: 404 });
  }

  return runWithTenant(resolved.tenantId, () => {
    if (!hasAppointments(getSchedulingMode())) {
      return NextResponse.json({ ok: false, error: "Online appointment booking is not enabled here." }, { status: 404 });
    }

    const dateCheck = validateSelfBookDate(date);
    if (!dateCheck.ok) {
      return NextResponse.json({ ok: false, error: dateCheck.error }, { status: 400 });
    }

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
