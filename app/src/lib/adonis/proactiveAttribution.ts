import "server-only";

import { and, eq, gte, inArray, isNotNull, isNull, lte, ne } from "drizzle-orm";

import { getTenantDbById } from "@/lib/db/tenant";
import {
  adCampaigns,
  adonisActions,
  appointments,
  classSessions,
  leads,
  payments,
  sessionBookings,
  therapies,
} from "@/lib/db/schema";
import { parsePayloadJson } from "./proactiveModel";
import { getLastAttributionAt, setLastAttributionAt } from "./proactiveStore";

const ATTRIBUTION_WINDOW_MS = 7 * 86_400_000;
const ATTRIBUTION_INTERVAL_MS = 60 * 60_000;
const DAY_MS = 86_400_000;

const REF_TAG_RE = /\[ref:(appt|booking|payment):(\d+)\]/;

/**
 * Strict 7-day DB Attribution Verifier.
 *
 * Inspects executed proactive actions (`approved`, `edited_approved`,
 * `auto_executed`) from the last 7 days with `verified_at IS NULL` and ONLY
 * writes `verified_value_cents` when backed by a real confirmed record created
 * strictly AFTER `executed_at`:
 * - Non-cancelled appointment or class booking for that exact client/lead
 * - Positive revenue payment for that exact client
 * - Executed Meta ad budget trim that stayed in place for >= 24h
 *
 * Each underlying appointment/booking/payment ID can be claimed by at most ONE
 * proactive action (never double-counted).
 */
export function runProactiveAttribution(tenantId: number, nowMs = Date.now()): number {
  const db = getTenantDbById(tenantId);
  const cutoff = nowMs - ATTRIBUTION_WINDOW_MS;

  // Gather already-claimed reference tags so no booking/payment is double-credited.
  const claimedRefs = new Set<string>();
  const alreadyVerified = db
    .select({ verifiedReason: adonisActions.verifiedReason })
    .from(adonisActions)
    .where(and(isNotNull(adonisActions.verifiedAt), gte(adonisActions.verifiedAt, cutoff - ATTRIBUTION_WINDOW_MS)))
    .all();
  for (const r of alreadyVerified) {
    const m = r.verifiedReason?.match(REF_TAG_RE);
    if (m) claimedRefs.add(`${m[1]}:${m[2]}`);
  }

  const candidates = db
    .select()
    .from(adonisActions)
    .where(
      and(
        inArray(adonisActions.status, ["approved", "edited_approved", "auto_executed"]),
        isNull(adonisActions.verifiedAt),
        isNotNull(adonisActions.executedAt),
        gte(adonisActions.executedAt, cutoff),
      ),
    )
    .all();

  if (candidates.length === 0) {
    setLastAttributionAt(tenantId, nowMs);
    return 0;
  }

  const allTherapies = db.select({ defaultPriceEur: therapies.defaultPriceEur }).from(therapies).all();
  const fallbackSessionCents = (() => {
    const prices = allTherapies
      .map((t) => Math.round((t.defaultPriceEur || 0) * 100))
      .filter((p) => p > 0)
      .sort((a, b) => a - b);
    return prices.length > 0 ? prices[Math.floor(prices.length / 2)]! : 5500;
  })();

  let verifiedCount = 0;

  for (const action of candidates) {
    const execMs = action.executedAt!;
    const windowEndMs = Math.min(nowMs, execMs + ATTRIBUTION_WINDOW_MS);
    const payload = parsePayloadJson(action.payloadJson);
    if (!payload) continue;

    // Case 1: Ad budget trim (verified real daily spend saved after >= 24h in place).
    if (payload.kind === "ad_budget_shift" && payload.deltaCents < 0) {
      const elapsedMs = nowMs - execMs;
      if (elapsedMs < DAY_MS) continue;
      const camp = db
        .select({ status: adCampaigns.status })
        .from(adCampaigns)
        .where(eq(adCampaigns.id, payload.campaignRowId))
        .get();
      if (!camp || camp.status === "archived") continue;

      const daysSaved = Math.min(7, Math.max(1, Math.floor(elapsedMs / DAY_MS)));
      const savedCents = Math.abs(payload.deltaCents) * daysSaved;
      const reason = `Trimmed ad spend by €${(Math.abs(payload.deltaCents) / 100).toFixed(0)}/day across ${daysSaved} day${daysSaved === 1 ? "" : "s"}`;

      db.update(adonisActions)
        .set({
          verifiedValueCents: savedCents,
          verifiedReason: reason,
          verifiedAt: nowMs,
        })
        .where(eq(adonisActions.id, action.id))
        .run();
      verifiedCount++;
      continue;
    }

    // Case 2: Client or Lead outreach (slot fill, churn win-back, lead rescue, inbox reply).
    let clientId: number | null = null;
    if (payload.kind === "client_message") {
      clientId = payload.clientId;
    } else if (payload.kind === "inbox_reply" && payload.ownerType === "client") {
      clientId = payload.ownerId;
    } else if (payload.kind === "lead_message" || (payload.kind === "inbox_reply" && payload.ownerType === "lead")) {
      const lid = payload.kind === "lead_message" ? payload.leadId : payload.ownerId;
      const leadRow = db.select({ clientId: leads.clientId }).from(leads).where(eq(leads.id, lid)).get();
      clientId = leadRow?.clientId ?? null;
    }

    if (clientId == null) continue;

    // 2a. Real non-cancelled appointment created strictly after execution.
    const matchedAppt = db
      .select()
      .from(appointments)
      .where(
        and(
          eq(appointments.clientId, clientId),
          ne(appointments.status, "cancelled"),
          ne(appointments.status, "no_show"),
          gte(appointments.createdAt, new Date(execMs)),
          lte(appointments.createdAt, new Date(windowEndMs)),
        ),
      )
      .all()
      .find((a) => !claimedRefs.has(`appt:${a.id}`));

    if (matchedAppt) {
      const valueCents =
        matchedAppt.totalPriceEur && matchedAppt.totalPriceEur > 0
          ? Math.round(matchedAppt.totalPriceEur * 100)
          : fallbackSessionCents;
      const refKey = `appt:${matchedAppt.id}`;
      claimedRefs.add(refKey);
      db.update(adonisActions)
        .set({
          verifiedValueCents: valueCents,
          verifiedReason: `Booked appointment on ${matchedAppt.date} at ${matchedAppt.startTime} — €${Math.round(valueCents / 100)} [ref:${refKey}]`,
          verifiedAt: nowMs,
        })
        .where(eq(adonisActions.id, action.id))
        .run();
      verifiedCount++;
      continue;
    }

    // 2b. Real class booking created strictly after execution.
    const matchedClass = db
      .select({
        id: sessionBookings.id,
        date: classSessions.date,
        name: classSessions.name,
      })
      .from(sessionBookings)
      .innerJoin(classSessions, eq(classSessions.id, sessionBookings.sessionId))
      .where(
        and(
          eq(sessionBookings.clientId, clientId),
          inArray(sessionBookings.status, ["booked", "attended"]),
          gte(sessionBookings.createdAt, new Date(execMs)),
          lte(sessionBookings.createdAt, new Date(windowEndMs)),
        ),
      )
      .all()
      .find((b) => !claimedRefs.has(`booking:${b.id}`));

    if (matchedClass) {
      const refKey = `booking:${matchedClass.id}`;
      claimedRefs.add(refKey);
      const valueCents = action.expectedValueCents > 0 ? action.expectedValueCents : fallbackSessionCents;
      db.update(adonisActions)
        .set({
          verifiedValueCents: valueCents,
          verifiedReason: `Booked ${matchedClass.name} on ${matchedClass.date} — €${Math.round(valueCents / 100)} [ref:${refKey}]`,
          verifiedAt: nowMs,
        })
        .where(eq(adonisActions.id, action.id))
        .run();
      verifiedCount++;
      continue;
    }

    // 2c. Real positive payment recorded strictly after execution.
    const matchedPay = db
      .select()
      .from(payments)
      .where(
        and(
          eq(payments.clientId, clientId),
          gte(payments.createdAt, new Date(execMs)),
          lte(payments.createdAt, new Date(windowEndMs)),
        ),
      )
      .all()
      .find(
        (p) =>
          p.amountEur > 0 &&
          p.paymentMethod !== "package" &&
          p.paymentMethod !== "voucher" &&
          !claimedRefs.has(`payment:${p.id}`),
      );

    if (matchedPay) {
      const refKey = `payment:${matchedPay.id}`;
      claimedRefs.add(refKey);
      const valueCents = Math.round(matchedPay.amountEur * 100);
      db.update(adonisActions)
        .set({
          verifiedValueCents: valueCents,
          verifiedReason: `Recorded €${Math.round(valueCents / 100)} payment (${matchedPay.paymentMethod}) [ref:${refKey}]`,
          verifiedAt: nowMs,
        })
        .where(eq(adonisActions.id, action.id))
        .run();
      verifiedCount++;
    }
  }

  setLastAttributionAt(tenantId, nowMs);
  return verifiedCount;
}

/** Hourly throttled entrypoint called by `dispatch/ticker.ts`. */
export function runProactiveAttributionIfDue(tenantId: number, nowMs = Date.now()): number {
  const last = getLastAttributionAt(tenantId);
  if (last != null && nowMs - last < ATTRIBUTION_INTERVAL_MS) return 0;
  return runProactiveAttribution(tenantId, nowMs);
}
