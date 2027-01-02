import { revalidatePath } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";

import { bookAppointment } from "@/lib/appointments/book";
import { parseArrival } from "@/lib/arrival";
import { getBusinessProfileForTenant } from "@/lib/businessProfile";
import { resolvePublicSite } from "@/lib/cms/resolveHost";
import { siteRequestHost } from "@/lib/cms/requestHost";
import { runWithTenant } from "@/lib/db/tenant";
import { adContextFromRequest } from "@/lib/facebook/capi";
import { onlineBookingArrived } from "@/lib/leads/intake";
import { clientIp, rateLimit } from "@/lib/rateLimit";
import {
  findActiveTherapy,
  validateSelfBookDate,
  validateSelfBookTime,
} from "@/lib/scheduling/selfBookSlots";
import { getSchedulingMode } from "@/lib/settings";
import { hasAppointments } from "@/lib/scheduling/mode";

export const dynamic = "force-dynamic";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * POST /api/site/book
 *
 * Zero-commission public 1:1 clinic appointment self-booking for `/book`
 * (and `?embed=1` embeds on clinic sites). Rate-limited, honeypot-guarded,
 * and enforced by the exact same Booking Rules engine (`bookAppointment`).
 */
export async function POST(req: NextRequest) {
  const rl = rateLimit(`site-book-create:${clientIp(req)}`, 12, 10 * 60_000);
  if (!rl.ok) {
    return NextResponse.json(
      { ok: false, error: "Too many booking attempts. Please wait a few minutes or call the clinic." },
      { status: 429 },
    );
  }

  const body = (await req.json().catch(() => null)) as {
    siteSlug?: string;
    therapyId?: number;
    date?: string;
    startTime?: string;
    firstName?: string;
    lastName?: string;
    email?: string;
    phone?: string;
    notes?: string;
    website?: string;
    arrival?: unknown;
  } | null;

  // Honeypot silent acceptance to deflect bots without signalling.
  if (body?.website && String(body.website).trim().length > 0) {
    return NextResponse.json({ ok: true, id: 0, ignored: true });
  }

  const siteParam = String(body?.siteSlug ?? "").trim() || undefined;
  const resolved = resolvePublicSite({ host: siteRequestHost(), siteParam });
  if (!resolved) {
    return NextResponse.json({ ok: false, error: "Clinic booking page not found." }, { status: 404 });
  }

  const therapyId = Number(body?.therapyId ?? 0);
  const date = String(body?.date ?? "").trim();
  const startTime = String(body?.startTime ?? "").trim();
  const firstName = String(body?.firstName ?? "").trim().slice(0, 80);
  const lastName = String(body?.lastName ?? "").trim().slice(0, 80);
  const email = String(body?.email ?? "").trim().slice(0, 140);
  const phone = String(body?.phone ?? "").trim().slice(0, 40);
  const notes = String(body?.notes ?? "").trim().slice(0, 300) || null;

  if (!firstName) {
    return NextResponse.json({ ok: false, error: "Enter your first name." }, { status: 400 });
  }
  if (!email && !phone) {
    return NextResponse.json({ ok: false, error: "Enter an email address or phone number for confirmation." }, { status: 400 });
  }
  if (email && !EMAIL_RE.test(email)) {
    return NextResponse.json({ ok: false, error: "Enter a valid email address." }, { status: 400 });
  }

  const profile = getBusinessProfileForTenant(resolved.tenantId);

  return runWithTenant(resolved.tenantId, async () => {
    if (!hasAppointments(getSchedulingMode())) {
      return NextResponse.json({ ok: false, error: "Online appointment booking is not enabled here." }, { status: 404 });
    }

    const dateCheck = validateSelfBookDate(date);
    if (!dateCheck.ok) {
      return NextResponse.json({ ok: false, error: dateCheck.error }, { status: 400 });
    }
    const timeCheck = validateSelfBookTime(date, startTime);
    if (!timeCheck.ok) {
      return NextResponse.json({ ok: false, error: timeCheck.error }, { status: 400 });
    }

    const therapy = findActiveTherapy(therapyId);
    if (!therapy) {
      return NextResponse.json({ ok: false, error: "Select an available treatment." }, { status: 404 });
    }

    const booked = await bookAppointment({
      walkIn: { firstName, lastName, email, phone },
      date,
      startTime,
      durationMinutes: therapy.durationMinutes,
      therapyIds: [therapy.id],
      totalPriceEur: therapy.priceEur,
      paymentMethod: "unpaid",
      notes: notes ? `Online self-booking: ${notes}` : "Online self-booking",
      status: "scheduled",
      override: false,
      enforceGrid: true,
    });

    const arrival = parseArrival(body?.arrival);
    const adCtx = adContextFromRequest(req);

    if (!booked.ok) {
      return NextResponse.json({ ok: false, error: booked.error }, { status: booked.status });
    }

    // Preserve ad/UTM arrival (inheriting 30-day traced touches under Same person)
    // and route card attribution + CAPI through Enquiry intake.
    try {
      onlineBookingArrived({
        bookingId: booked.id,
        clientId: booked.clientId,
        siteId: resolved.site.id,
        adContext: adCtx,
        person: { firstName, lastName: lastName || null, email: email || null, phone: phone || null },
        therapyInterest: therapy.name,
        notes: `Booked ${therapy.name} online (${date} ${startTime}).`,
        arrival,
      });
    } catch (err) {
      console.error("[site/book] arrival attribution failed:", err);
    }

    revalidatePath("/calendar");
    revalidatePath("/appointments");

    return NextResponse.json({
      ok: true,
      id: booked.id,
      date,
      startTime,
      endTime: booked.endTime,
      therapyName: therapy.name,
      priceEur: therapy.priceEur,
      businessName: profile.businessName || resolved.site.name,
      location: profile.location || null,
      phone: profile.phone || null,
    });
  });
}
