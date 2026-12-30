import { NextResponse, type NextRequest } from "next/server";
import { and, asc, eq, gte, inArray } from "drizzle-orm";

import { businessContact } from "@/lib/agreements";
import { clientDashboard } from "@/lib/clientApp";
import { getCurrentClient } from "@/lib/clientAuth";
import { answerMemberConcierge } from "@/lib/clientapp/conciergeModel";
import { clientCreditStanding, getTenantClientAppCapabilities } from "@/lib/clientapp/selfBooking";
import { db } from "@/lib/db";
import { appointments, therapies } from "@/lib/db/schema";
import { bodyScansEnabled, getScanProfile, listClientScans } from "@/lib/inbody/scans";
import { getTenantLocaleFor } from "@/lib/locale/regionStore";
import { buildReadinessSnapshot } from "@/lib/wearables/readiness";
import { connectionsFor, recentDays } from "@/lib/wearables/store";

export const dynamic = "force-dynamic";

/**
 * Authenticated 24/7 self-service concierge for `/app` members.
 * Strictly reads only the signed-in `clientId`'s own records.
 */
export async function POST(req: NextRequest) {
  const current = getCurrentClient();
  if (!current) {
    return NextResponse.json({ ok: false, error: "Sign in to use the member assistant." }, { status: 401 });
  }

  const body = (await req.json().catch(() => null)) as { question?: string } | null;
  const question = String(body?.question ?? "").trim();
  if (!question || question.length > 500) {
    return NextResponse.json({ ok: false, error: "Ask a short question up to 500 characters." }, { status: 400 });
  }

  const { clientId, tenantId, client } = current;
  const tl = getTenantLocaleFor(tenantId);
  const caps = getTenantClientAppCapabilities(tenantId);
  const dash = clientDashboard(clientId);
  const mem = dash.membership;
  const creditStanding = clientCreditStanding(clientId, tl.todayIso());

  const devices = connectionsFor(tenantId, clientId);
  const readiness = devices.length > 0 ? buildReadinessSnapshot(recentDays(tenantId, clientId, 7)) : null;

  const scansOn = bodyScansEnabled(tenantId);
  let latestScan: { dateLabel: string; weightKg?: number; smmKg?: number; pbfPct?: number } | null = null;
  if (scansOn && getScanProfile(clientId).consentAt) {
    const scan = listClientScans(clientId).find((s) => Object.keys(s.metrics).length > 0);
    if (scan) {
      latestScan = {
        dateLabel: tl.formatMonthDay(scan.measuredAt),
        weightKg: scan.metrics.weight,
        smmKg: scan.metrics.smm,
        pbfPct: scan.metrics.pbf,
      };
    }
  }

  let nextAppointment: { name: string; date: string; startTime: string } | null = null;
  if (caps.canSelfBookAppointments) {
    const upcoming = db
      .select({
        date: appointments.date,
        startTime: appointments.startTime,
        therapyIds: appointments.therapyIds,
      })
      .from(appointments)
      .where(
        and(
          eq(appointments.clientId, clientId),
          gte(appointments.date, tl.todayIso()),
          inArray(appointments.status, ["scheduled", "confirmed"]),
        ),
      )
      .orderBy(asc(appointments.date), asc(appointments.startTime))
      .get();
    if (upcoming) {
      let ids: number[] = [];
      try {
        const parsed = JSON.parse(upcoming.therapyIds);
        if (Array.isArray(parsed)) ids = parsed.map(Number).filter((n) => Number.isFinite(n));
      } catch {
        ids = [];
      }
      const names =
        ids.length > 0
          ? db
              .select({ name: therapies.name })
              .from(therapies)
              .where(inArray(therapies.id, ids))
              .all()
              .map((t) => t.name)
          : [];
      nextAppointment = {
        name: names.length > 0 ? names.join(" + ") : "Clinic appointment",
        date: upcoming.date,
        startTime: upcoming.startTime,
      };
    }
  }

  const reply = answerMemberConcierge(question, {
    businessName: businessContact().name,
    firstName: client.firstName ?? "",
    membership: mem
      ? {
          name: mem.name,
          status: mem.status,
          priceEur: tl.formatCents(mem.priceCents),
          nextBillingDate: mem.nextBillingDate,
        }
      : null,
    packages: creditStanding.coachPackages,
    nextClass: dash.nextClass
      ? { name: dash.nextClass.name, date: dash.nextClass.date, startTime: dash.nextClass.startTime }
      : null,
    nextAppointment,
    readiness,
    latestScan,
    weekAttended: dash.weekAttended,
    weekBooked: dash.weekBooked,
    bodyScansEnabled: scansOn,
    schedulingMode: caps.schedulingMode,
    capabilities: caps,
  });

  return NextResponse.json({ ok: true, reply });
}
