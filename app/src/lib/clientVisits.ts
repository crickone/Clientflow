import "server-only";

import { sql } from "drizzle-orm";

import { db as ambientDb } from "@/lib/db";
import type { TenantDb } from "@/lib/db/tenant";
import { dublinDay } from "@/lib/cashModel";

/**
 * One rule for "is this client active" and "when were they last in", shared
 * by the daily lapse sweep (lib/pipeline/lapse), the clients list and the
 * client profile, so a gym member who only comes to classes reads the same
 * everywhere as a clinic client who books appointments.
 *
 * Active (within ACTIVE_DAYS): an appointment dated in the window (past visit
 * or upcoming booking) that was not cancelled or missed, a payment taken in
 * the window, a class attended in the window, a class booked for today or
 * later that is still on, or a membership that is active now.
 *
 * A visit: a completed appointment or an attended class.
 *
 * `h` is the tenant DB; it defaults to the request's own (ambient) DB. The
 * lapse job passes its explicit connection.
 */

export const ACTIVE_DAYS = 90;

export interface ActivityCutoff {
  /** The window's start as a calendar date (UTC). */
  cutoffIso: string;
  cutoffMs: number;
  /** Today (Irish): a class booked for today or later counts. */
  todayIso: string;
}

/** The window's start as a calendar date (UTC) and as ms, plus today. */
export function activityCutoff(nowMs: number = Date.now(), days: number = ACTIVE_DAYS): ActivityCutoff {
  const cutoffMs = nowMs - days * 86_400_000;
  return { cutoffIso: new Date(cutoffMs).toISOString().slice(0, 10), cutoffMs, todayIso: dublinDay(nowMs) };
}

/** Ids of every client active since the cutoff. One query. */
export function activeClientIds(cutoff: ActivityCutoff, h: TenantDb = ambientDb): Set<number> {
  const rows = h.all<{ id: number }>(sql`
    SELECT client_id AS id FROM appointments
      WHERE date >= ${cutoff.cutoffIso} AND status NOT IN ('cancelled', 'no_show')
    UNION SELECT client_id FROM payments WHERE created_at >= ${cutoff.cutoffMs}
    UNION SELECT b.client_id FROM session_bookings b JOIN class_sessions s ON s.id = b.session_id
      WHERE (b.status = 'attended' AND s.date >= ${cutoff.cutoffIso})
         OR (b.status = 'booked' AND s.status = 'scheduled' AND s.date >= ${cutoff.todayIso})
    UNION SELECT client_id FROM client_memberships WHERE status = 'active'
  `);
  return new Set(rows.map((r) => Number(r.id)));
}

export interface ClientVisits {
  /** First visit date, YYYY-MM-DD. */
  first: string;
  /** Last visit date, YYYY-MM-DD. */
  last: string;
  /** Classes attended, all time. */
  classes: number;
}

/**
 * First and last visit per client (completed appointment or attended class),
 * plus classes attended. One grouped query; pass a client id to read one.
 */
export function visitsByClient(clientId?: number, h: TenantDb = ambientDb): Map<number, ClientVisits> {
  const one = clientId === undefined ? sql`` : sql`WHERE client_id = ${clientId}`;
  const rows = h.all<{ id: number; first: string; last: string; classes: number }>(sql`
    SELECT client_id AS id, MIN(d) AS first, MAX(d) AS last, SUM(cls) AS classes FROM (
      SELECT b.client_id AS client_id, s.date AS d, 1 AS cls
        FROM session_bookings b JOIN class_sessions s ON s.id = b.session_id
        WHERE b.status = 'attended'
      UNION ALL
      SELECT client_id, date, 0 FROM appointments WHERE status = 'completed'
    ) ${one}
    GROUP BY client_id
  `);
  return new Map(rows.map((r) => [Number(r.id), { first: r.first, last: r.last, classes: Number(r.classes ?? 0) }]));
}

export interface ClientClassBooking {
  id: number;
  date: string;
  startTime: string;
  name: string;
  status: "booked" | "attended" | "no_show" | "cancelled";
}

/** One client's class bookings, newest first. */
export function classBookingsFor(clientId: number, h: TenantDb = ambientDb): ClientClassBooking[] {
  return h.all<ClientClassBooking>(sql`
    SELECT b.id AS id, s.date AS date, s.start_time AS startTime, s.name AS name, b.status AS status
      FROM session_bookings b JOIN class_sessions s ON s.id = b.session_id
      WHERE b.client_id = ${clientId}
      ORDER BY s.date DESC, s.start_time DESC, b.id DESC
  `);
}
