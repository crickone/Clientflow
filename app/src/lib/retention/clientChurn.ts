import "server-only";

import { sql } from "drizzle-orm";

import { db as ambientDb } from "@/lib/db";
import type { TenantDb } from "@/lib/db/tenant";
import { dublinDay } from "@/lib/cashModel";
import { addDaysIso, type DirectoryFacts } from "@/lib/clients/directoryModel";
import {
  scoreMemberChurnRisk,
  type ChurnRiskAssessment,
} from "./outcomeAndChurn";

function daysBetweenIso(fromIso: string, toIso: string): number {
  const [fy, fm, fd] = fromIso.split("-").map(Number);
  const [ty, tm, td] = toIso.split("-").map(Number);
  const a = Date.UTC(fy, fm - 1, fd);
  const b = Date.UTC(ty, tm - 1, td);
  return Math.max(0, Math.round((b - a) / 86_400_000));
}

/**
 * Batch-compute explainable churn risk assessments for every client in a fixed
 * number of lightweight SQL queries (reusing `directoryFacts` for last visit
 * and active/expiring plan data).
 */
export function computeClientChurnMap(
  clientIds: readonly number[],
  facts: ReadonlyMap<number, DirectoryFacts>,
  nowMs: number = Date.now(),
  h: TenantDb = ambientDb,
): Map<number, ChurnRiskAssessment> {
  const today = dublinDay(nowMs);
  const cutoff30 = addDaysIso(today, -30);
  const cutoff60 = addDaysIso(today, -60);
  const cutoff14 = addDaysIso(today, -14);

  const last30 = new Map<number, number>();
  const prior30 = new Map<number, number>();
  const noShows14 = new Map<number, number>();

  // Attended classes + completed/past appointments over the last 60 days.
  const visitRows = h.all<{ clientId: number; last30: number; prior30: number }>(sql`
    SELECT clientId,
           SUM(CASE WHEN date >= ${cutoff30} THEN 1 ELSE 0 END) AS last30,
           SUM(CASE WHEN date < ${cutoff30} AND date >= ${cutoff60} THEN 1 ELSE 0 END) AS prior30
      FROM (
        SELECT b.client_id AS clientId, s.date AS date
          FROM session_bookings b JOIN class_sessions s ON s.id = b.session_id
         WHERE b.status = 'attended' AND s.date >= ${cutoff60} AND s.date <= ${today}
        UNION ALL
        SELECT a.client_id AS clientId, a.date AS date
          FROM appointments a
         WHERE (a.status = 'completed' OR (a.status IN ('scheduled', 'confirmed') AND a.date < ${today}))
           AND a.date >= ${cutoff60} AND a.date <= ${today}
      )
     GROUP BY clientId
  `);
  for (const r of visitRows) {
    last30.set(Number(r.clientId), Number(r.last30) || 0);
    prior30.set(Number(r.clientId), Number(r.prior30) || 0);
  }

  // Recent no-shows in the last 14 days across appointments and classes.
  const missRows = h.all<{ clientId: number; misses: number }>(sql`
    SELECT clientId, COUNT(*) AS misses
      FROM (
        SELECT a.client_id AS clientId
          FROM appointments a
         WHERE a.status = 'no_show' AND a.date >= ${cutoff14} AND a.date <= ${today}
        UNION ALL
        SELECT b.client_id AS clientId
          FROM session_bookings b JOIN class_sessions s ON s.id = b.session_id
         WHERE b.status = 'no_show' AND s.date >= ${cutoff14} AND s.date <= ${today}
      )
     GROUP BY clientId
  `);
  for (const r of missRows) {
    noShows14.set(Number(r.clientId), Number(r.misses) || 0);
  }

  const out = new Map<number, ChurnRiskAssessment>();
  for (const id of clientIds) {
    const f = facts.get(id);
    const daysSinceLastVisit = f?.last ? daysBetweenIso(f.last.date, today) : null;
    const plan = f?.plan ?? null;
    const unusedExpiringCredits =
      plan && plan.kind === "package" && plan.state === "ending" && plan.left !== null && plan.left > 0
        ? plan.left
        : 0;
    const hasActiveMembership = Boolean(plan && plan.kind === "membership");
    const hasActivePlan = Boolean(plan);
    const hasUpcomingBooking = Boolean(f?.next);

    out.set(
      id,
      scoreMemberChurnRisk({
        daysSinceLastVisit,
        visitsLast30d: last30.get(id) ?? 0,
        visitsPrior30d: prior30.get(id) ?? 0,
        noShowsLast14d: noShows14.get(id) ?? 0,
        unusedExpiringCredits,
        hasActiveMembership,
        hasActivePlan,
        hasUpcomingBooking,
      }),
    );
  }

  return out;
}

/** Build a safe, operator-reviewed prompt starter for Adonis when checking in on an at-risk member. */
export function buildCheckInPrompt(memberName: string, risk: ChurnRiskAssessment): string {
  const signalText = risk.signals.length > 0 ? risk.signals.slice(0, 2).join("; ") : "declining attendance";
  return `Draft a short, warm personal WhatsApp check-in for ${memberName} (${signalText}). Suggest two open slots this week and wait for my approval before sending.`;
}
