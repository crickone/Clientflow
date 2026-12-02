import "server-only";

import { and, eq, ne } from "drizzle-orm";

import { db } from "@/lib/db";
import { appointments } from "@/lib/db/schema";
import { getBusinessProfile } from "@/lib/businessProfile";
import { dayPlan } from "@/lib/scheduling/bookingRulesRepo";
import { offer } from "@/lib/scheduling/bookingRules";
import { getWhatsAppBridge, isWhatsAppConfigured } from "@/lib/whatsapp";
import { normalizePhone } from "@/lib/whatsapp/phone";
import { evaluateAutonomy } from "./autonomyPolicy";
import {
  getAutonomyPolicy,
  getMorningBriefLastSentDate,
  markMorningBriefSent,
} from "./autonomyStore";
import { formatMorningBriefMessage, morningBriefDueDate } from "./morningBriefModel";
import { getTodayCounts } from "./today";

/**
 * Send today's scheduled Morning Operations Brief to the business owner's
 * WhatsApp once per local day when enabled in Autonomy Policy (`morning_brief`
 * tier = "autopilot" and `morningBriefPhone` configured).
 * Runs inside `runWithTenant(tenantId, ...)`.
 */
export async function dispatchMorningBriefIfDue(
  tenantId: number,
  baseUrl: string,
  nowMs = Date.now(),
): Promise<boolean> {
  const policy = getAutonomyPolicy();
  if (!policy.morningBriefPhone) return false;
  if (!isWhatsAppConfigured()) return false;

  const evalResult = evaluateAutonomy({
    domain: "morning_brief",
    policy,
    confidence: 1,
  });
  if (evalResult.verdict !== "execute_now") return false;

  const dueDate = morningBriefDueDate({
    nowMs,
    sendTimeHm: policy.morningBriefTimeHm,
    lastSentDate: getMorningBriefLastSentDate(),
  });
  if (!dueDate) return false;

  const toPhone = normalizePhone(policy.morningBriefPhone);
  if (!toPhone) return false;

  const business = getBusinessProfile();
  const counts = getTodayCounts({ tenantId, withSales: true, now: nowMs });

  const todayAppts = db
    .select({ id: appointments.id })
    .from(appointments)
    .where(and(eq(appointments.date, dueDate), ne(appointments.status, "cancelled")))
    .all();

  let openSlotsToday = 0;
  try {
    const plan = dayPlan(dueDate);
    if (plan.hours) {
      const offered = offer(plan, { therapyIds: [], durationMinutes: 60 });
      openSlotsToday = offered.times.filter((t) => t.free).length;
    }
  } catch {
    openSlotsToday = 0;
  }

  const origin = baseUrl.replace(/\/+$/, "");
  const message = formatMorningBriefMessage({
    businessName: business.businessName || "Your workspace",
    dateIso: dueDate,
    counts,
    bookedToday: todayAppts.length,
    openSlotsToday,
    cockpitUrl: `${origin}/adonis`,
  });

  await getWhatsAppBridge().sendText(toPhone, message);
  markMorningBriefSent(dueDate);
  return true;
}
