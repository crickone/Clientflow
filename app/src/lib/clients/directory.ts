import "server-only";

import { sql } from "drizzle-orm";

import { db as ambientDb } from "@/lib/db";
import type { TenantDb } from "@/lib/db/tenant";
import { dublinDay } from "@/lib/cashModel";
import { dublinHHMM } from "@/lib/classes/classRowState";
import { loadLedger } from "@/lib/sessionPackages";
import { pickPlan, type DirectoryFacts, type DirectoryVisit, type PlanCandidate } from "./directoryModel";

/**
 * What the Members (Clients) list shows for every person in the business, in
 * a fixed number of queries however many people there are:
 *
 *   - plan: their current membership or package (./directoryModel pickPlan).
 *     An active membership; a class package (client_packages) still active by
 *     its ledger with sessions left; a prepaid treatment package (packages)
 *     that is active, not past its use-by date and has sessions not yet used.
 *   - last: the latest class they attended (session_bookings "attended") or
 *     appointment they came to (completed, or booked and its start has gone by;
 *     cancelled and no-show never count).
 *   - next: the earliest class they are booked on that is still on, or
 *     appointment booked or confirmed, that starts after now.
 *
 * Times are Irish: "now" is the Dublin date and HH:mm at `nowMs`. `h` is the
 * tenant DB; it defaults to the request's own.
 */
export function directoryFacts(nowMs: number = Date.now(), h: TenantDb = ambientDb): Map<number, DirectoryFacts> {
  const today = dublinDay(nowMs);
  const now = dublinHHMM(new Date(nowMs));
  const out = new Map<number, DirectoryFacts>();
  const entry = (id: number): DirectoryFacts => {
    let f = out.get(id);
    if (!f) {
      f = { plan: null, last: null, next: null };
      out.set(id, f);
    }
    return f;
  };

  // Treatment names for appointments, read once.
  const therapyNames = new Map(
    h.all<{ id: number; name: string }>(sql`SELECT id, name FROM therapies`).map((t) => [Number(t.id), t.name]),
  );
  const treatments = (json: string | null): string | null => {
    let ids: unknown;
    try {
      ids = JSON.parse(json || "[]");
    } catch {
      return null;
    }
    if (!Array.isArray(ids)) return null;
    const names = ids.map((id) => therapyNames.get(Number(id))).filter((n): n is string => Boolean(n));
    return names.length ? names.join(", ") : null;
  };

  type VisitRow = { clientId: number; kind: "class" | "appointment"; id: number; date: string; time: string; name: string | null };
  const toVisit = (r: VisitRow): DirectoryVisit => ({
    kind: r.kind,
    id: Number(r.id),
    date: r.date,
    time: r.time,
    name: r.kind === "class" ? r.name || null : treatments(r.name),
  });

  // Last attended: one row per person, the latest by date then start time.
  const lastRows = h.all<VisitRow>(sql`
    SELECT clientId, kind, id, date, time, name FROM (
      SELECT clientId, kind, id, date, time, name,
             ROW_NUMBER() OVER (PARTITION BY clientId ORDER BY date DESC, time DESC, kind) AS rn
        FROM (
          SELECT b.client_id AS clientId, 'class' AS kind, s.id AS id, s.date AS date, s.start_time AS time, s.name AS name
            FROM session_bookings b JOIN class_sessions s ON s.id = b.session_id
            WHERE b.status = 'attended'
          UNION ALL
          SELECT a.client_id, 'appointment', a.id, a.date, a.start_time, a.therapy_ids
            FROM appointments a
            WHERE a.status = 'completed'
               OR (a.status IN ('scheduled', 'confirmed')
                   AND (a.date < ${today} OR (a.date = ${today} AND a.start_time <= ${now})))
        )
    ) WHERE rn = 1
  `);
  for (const r of lastRows) entry(Number(r.clientId)).last = toVisit(r);

  // Next booking: one row per person, the earliest still to start.
  const nextRows = h.all<VisitRow>(sql`
    SELECT clientId, kind, id, date, time, name FROM (
      SELECT clientId, kind, id, date, time, name,
             ROW_NUMBER() OVER (PARTITION BY clientId ORDER BY date ASC, time ASC, kind) AS rn
        FROM (
          SELECT b.client_id AS clientId, 'class' AS kind, s.id AS id, s.date AS date, s.start_time AS time, s.name AS name
            FROM session_bookings b JOIN class_sessions s ON s.id = b.session_id
            WHERE b.status = 'booked' AND s.status = 'scheduled'
              AND (s.date > ${today} OR (s.date = ${today} AND s.start_time > ${now}))
          UNION ALL
          SELECT a.client_id, 'appointment', a.id, a.date, a.start_time, a.therapy_ids
            FROM appointments a
            WHERE a.status IN ('scheduled', 'confirmed')
              AND (a.date > ${today} OR (a.date = ${today} AND a.start_time > ${now}))
        )
    ) WHERE rn = 1
  `);
  for (const r of nextRows) entry(Number(r.clientId)).next = toVisit(r);

  // Plans: every candidate per person, then one pick each.
  const candidates = new Map<number, PlanCandidate[]>();
  const add = (clientId: number, c: PlanCandidate) => {
    const list = candidates.get(clientId);
    if (list) list.push(c);
    else candidates.set(clientId, [c]);
  };

  for (const m of h.all<{
    id: number;
    clientId: number;
    name: string;
    status: "active" | "ending" | "frozen";
    endDate: string | null;
    nextBillingDate: string | null;
  }>(sql`
    SELECT id, client_id AS clientId, membership_name AS name, status,
           end_date AS endDate, next_billing_date AS nextBillingDate
      FROM client_memberships
     WHERE status IN ('active', 'ending', 'frozen')
       AND (status != 'ending' OR end_date IS NULL OR end_date >= ${today})
  `)) {
    add(Number(m.clientId), {
      kind: "membership",
      id: Number(m.id),
      name: m.name,
      endDate: m.status === "ending" ? m.endDate : null,
      left: null,
      membershipStatus: m.status,
      resumesDate: m.status === "frozen" ? m.nextBillingDate : null,
    });
  }

  // Class packages: the packages ledger decides status and sessions used (booked classes held).
  const ledger = loadLedger(undefined, h, today);
  for (const r of ledger.rows) {
    const u = ledger.use.get(r.id);
    if (!u || u.status !== "active") continue;
    const left = r.unlimitedSessions ? null : Math.max(0, r.sessionsTotal - u.sessionsUsed);
    if (left !== null && left <= 0) continue;
    add(r.clientId, { kind: "package", id: r.id, name: r.packageName, endDate: u.endDate, left });
  }

  // Prepaid treatment packages. Sessions booked but not done yet are held
  // (lib/packageBalance bookedByPackage), so "left" is what can still be booked.
  for (const p of h.all<{ id: number; clientId: number; name: string; total: number; used: number; endDate: string; booked: number }>(sql`
    SELECT p.id AS id, p.client_id AS clientId, p.package_name AS name, p.total_sessions AS total,
           p.sessions_used AS used, p.expiry_date AS endDate,
           (SELECT COUNT(DISTINCT pay.appointment_id) FROM payments pay
              JOIN appointments a ON a.id = pay.appointment_id
             WHERE pay.package_id = p.id AND a.status IN ('scheduled', 'confirmed')) AS booked
      FROM packages p
     WHERE p.is_active = 1 AND p.expiry_date >= ${today} AND p.sessions_used < p.total_sessions
  `)) {
    const left = Math.max(0, Number(p.total) - Number(p.used) - Number(p.booked));
    add(Number(p.clientId), { kind: "package", id: Number(p.id), name: p.name, endDate: p.endDate, left });
  }

  for (const [clientId, list] of candidates) entry(clientId).plan = pickPlan(list, today);
  return out;
}

/** Everyone's id, for the Active / Lapsed counts in the page header. One query. */
export function allClientIds(h: TenantDb = ambientDb): number[] {
  return h.all<{ id: number }>(sql`SELECT id FROM clients`).map((r) => Number(r.id));
}
