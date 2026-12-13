import "server-only";

import { and, asc, eq, gte, inArray, lte, ne } from "drizzle-orm";

import { db } from "@/lib/db";
import { runWithTenant } from "@/lib/db/tenant";
import { automationLog, classSessions, clients, sessionBookings } from "@/lib/db/schema";
import { getBusinessProfileForTenant } from "@/lib/businessProfile";
import { clientAppBaseUrl } from "@/lib/clientAppHost";
import { dublinHHMM } from "@/lib/classes/classRowState";
import { sendReply } from "@/lib/chat";
import {
  escapeHtml,
  isEmailConfiguredForTenant,
  renderEmailShell,
  sendEmailForTenant,
  sendPlatformEmail,
  textToParagraphs,
} from "@/lib/email";
import { isModuleOn } from "@/lib/features";
import { notifyClassBooked } from "@/lib/notifications/notify";
import { logActivity } from "@/lib/queries";
import {
  getFeatureFlagsForTenant,
  getSchedulingModeForTenant,
  getThemeForTenant,
  readKey,
  setKey,
} from "@/lib/settings";
import { readTokenPayload, signTokenPayload } from "@/lib/signedToken";
import { addDaysIso, bookClientAsMember, materializeWeek, todayIso, weekStartMonday } from "@/lib/timetable";
import { memberCanSeeClass } from "@/lib/timetableModel";
import { clientBookingEligibility } from "@/lib/timetableRules";
import { isWhatsAppConfiguredForTenant } from "@/lib/whatsapp/config";
import {
  buildRecoveryMessage,
  findReplacementClass,
  isMissedRecoveryDue,
  type ReplacementPick,
} from "./missedRecoveryModel";

const SETTING_KEY = "missed_class_recovery_enabled";
const TRIGGER_KEY = "missed_class_recovery";
const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

export function isMissedClassRecoveryEnabled(): boolean {
  return readKey<boolean>(SETTING_KEY, true);
}

export function setMissedClassRecoveryEnabled(enabled: boolean): void {
  setKey(SETTING_KEY, Boolean(enabled));
}

interface RebookClaim {
  k: "rebook";
  tid: number;
  cid: number;
  sid: number;
  bid: number;
  exp: number;
}

export function signRebookToken(claim: Omit<RebookClaim, "k" | "exp">, ttlMs = TOKEN_TTL_MS): string | null {
  return signTokenPayload({
    k: "rebook",
    tid: claim.tid,
    cid: claim.cid,
    sid: claim.sid,
    bid: claim.bid,
    exp: Date.now() + ttlMs,
  });
}

export function parseRebookToken(token: string): RebookClaim | null {
  const raw = readTokenPayload(token);
  if (!raw || raw.k !== "rebook") return null;
  const tid = Number(raw.tid);
  const cid = Number(raw.cid);
  const sid = Number(raw.sid);
  const bid = Number(raw.bid);
  const exp = Number(raw.exp);
  if (![tid, cid, sid, bid, exp].every((n) => Number.isInteger(n) && n > 0)) return null;
  if (exp < Date.now()) return null;
  return { k: "rebook", tid, cid, sid, bid, exp };
}

export type RebookPreview =
  | {
      status: "ready" | "already_booked" | "full" | "passed";
      tenantId: number;
      businessName: string;
      firstName: string;
      sessionName: string;
      date: string;
      startTime: string;
      endTime: string;
      instructor: string | null;
      spotsLeft: number;
    }
  | { status: "invalid" };

/** Read-only view for `/app/rebook?token=...` — never throws, self-authorizing via HMAC token. */
export function inspectRebookToken(token: string): RebookPreview {
  const claim = parseRebookToken(token);
  if (!claim) return { status: "invalid" };

  return runWithTenant(claim.tid, () => {
    const client = db
      .select({ id: clients.id, firstName: clients.firstName })
      .from(clients)
      .where(eq(clients.id, claim.cid))
      .get();
    const session = db
      .select()
      .from(classSessions)
      .where(eq(classSessions.id, claim.sid))
      .get();
    if (!client || !session || session.status !== "scheduled") {
      return { status: "invalid" as const };
    }

    const bookings = db
      .select({ clientId: sessionBookings.clientId })
      .from(sessionBookings)
      .where(and(eq(sessionBookings.sessionId, session.id), ne(sessionBookings.status, "cancelled")))
      .all();
    const alreadyBooked = bookings.some((b) => b.clientId === client.id);
    const spotsLeft = Math.max(0, session.capacity - bookings.length);

    const today = todayIso();
    const nowT = dublinHHMM(new Date());
    const passed = session.date < today || (session.date === today && session.startTime.slice(0, 5) <= nowT);

    const status = alreadyBooked
      ? "already_booked"
      : passed
        ? "passed"
        : spotsLeft <= 0
          ? "full"
          : "ready";

    return {
      status,
      tenantId: claim.tid,
      businessName: getBusinessProfileForTenant(claim.tid).businessName,
      firstName: client.firstName,
      sessionName: session.name,
      date: session.date,
      startTime: session.startTime.slice(0, 5),
      endTime: session.endTime.slice(0, 5),
      instructor: session.instructor,
      spotsLeft,
    };
  });
}

export type OneTapRebookResult =
  | { ok: true; sessionName: string; date: string; startTime: string; alreadyBooked: boolean }
  | { ok: false; error: string };

/** Execute a 1-tap rebook from a verified HMAC token through canonical `bookClientAsMember`. */
export function executeOneTapRebook(token: string): OneTapRebookResult {
  const claim = parseRebookToken(token);
  if (!claim) {
    return { ok: false, error: "This rebook link has expired. Open your timetable to pick another class." };
  }

  return runWithTenant(claim.tid, () => {
    const session = db
      .select()
      .from(classSessions)
      .where(eq(classSessions.id, claim.sid))
      .get();
    if (!session || session.status !== "scheduled") {
      return { ok: false as const, error: "That class is no longer available." };
    }
    const res = bookClientAsMember(claim.sid, claim.cid);
    if (!res.ok) return { ok: false as const, error: res.error };

    if (res.newBooking) {
      notifyClassBooked(claim.sid, claim.cid, `recovery-rebook:${claim.bid}:${claim.sid}`);
      void logActivity(
        "class.missed_recovery_rebooked",
        `Member rebooked into ${session.name} (${session.date} ${session.startTime.slice(0, 5)}) via 1-tap missed-class prompt`,
        { clientId: claim.cid },
      );
    }

    return {
      ok: true as const,
      sessionName: session.name,
      date: session.date,
      startTime: session.startTime.slice(0, 5),
      alreadyBooked: !res.newBooking,
    };
  });
}

function findEligibleReplacement(
  clientId: number,
  missed: { sessionId: number; name: string; date: string; startTime: string },
  today: string,
  nowHHMM: string,
): ReplacementPick | null {
  const tomorrow = addDaysIso(today, 1);
  materializeWeek(weekStartMonday(today));
  materializeWeek(weekStartMonday(tomorrow));

  const sessions = db
    .select()
    .from(classSessions)
    .where(
      and(
        eq(classSessions.status, "scheduled"),
        gte(classSessions.date, today),
        lte(classSessions.date, tomorrow),
      ),
    )
    .orderBy(asc(classSessions.date), asc(classSessions.startTime))
    .all()
    .filter((s) => memberCanSeeClass(s.visibility));

  if (sessions.length === 0) return null;

  const ids = sessions.map((s) => s.id);
  const bookings = db
    .select({ sessionId: sessionBookings.sessionId, clientId: sessionBookings.clientId })
    .from(sessionBookings)
    .where(and(inArray(sessionBookings.sessionId, ids), ne(sessionBookings.status, "cancelled")))
    .all();

  const filled = new Map<number, number>();
  const mySet = new Set<number>();
  for (const b of bookings) {
    filled.set(b.sessionId, (filled.get(b.sessionId) ?? 0) + 1);
    if (b.clientId === clientId) mySet.add(b.sessionId);
  }

  // Only pass sessions the member is actually eligible to book under their plan.
  const eligibleCandidates = sessions
    .filter(
      (s) =>
        clientBookingEligibility(clientId, {
          id: s.id,
          date: s.date,
          startTime: s.startTime,
          status: s.status,
          requiresCredit: s.requiresCredit,
          visibility: s.visibility,
        }).ok,
    )
    .map((s) => ({
      id: s.id,
      name: s.name,
      date: s.date,
      startTime: s.startTime,
      endTime: s.endTime,
      instructor: s.instructor,
      location: s.location,
      capacity: s.capacity,
      filled: filled.get(s.id) ?? 0,
      alreadyBooked: mySet.has(s.id),
      status: s.status,
    }));

  return findReplacementClass({
    missed,
    upcoming: eligibleCandidates,
    todayIso: today,
    nowHHMM,
  });
}

export type SendRecoveryResult =
  | { ok: true; channel: "whatsapp" | "email"; replacementLabel: string }
  | { ok: false; error: string };

/**
 * Send one friendly 1-tap rebook prompt for a missed/cancelled booking.
 * Deduplicated per booking via `automation_log` (`sentTo = "booking:<id>"`)
 * unless `allowResend` is explicitly true (coach clicked the manual button).
 */
export async function sendMissedClassRecovery(
  tenantId: number,
  bookingId: number,
  opts?: { allowResend?: boolean; nowMs?: number },
): Promise<SendRecoveryResult> {
  const nowMs = opts?.nowMs ?? Date.now();
  const dedupeKey = `booking:${bookingId}`;

  if (!opts?.allowResend) {
    const already = db
      .select({ id: automationLog.id })
      .from(automationLog)
      .where(and(eq(automationLog.triggerKey, TRIGGER_KEY), eq(automationLog.sentTo, dedupeKey)))
      .get();
    if (already) return { ok: false, error: "Recovery prompt was already sent for this booking." };
  }

  const row = db
    .select({
      bookingId: sessionBookings.id,
      clientId: sessionBookings.clientId,
      bookingStatus: sessionBookings.status,
      sessionId: classSessions.id,
      sessionName: classSessions.name,
      sessionDate: classSessions.date,
      startTime: classSessions.startTime,
      firstName: clients.firstName,
      email: clients.email,
      phone: clients.phone,
    })
    .from(sessionBookings)
    .innerJoin(classSessions, eq(classSessions.id, sessionBookings.sessionId))
    .innerJoin(clients, eq(clients.id, sessionBookings.clientId))
    .where(eq(sessionBookings.id, bookingId))
    .get();

  if (!row) return { ok: false, error: "Booking not found." };
  if (row.bookingStatus !== "no_show" && row.bookingStatus !== "cancelled") {
    return { ok: false, error: "Only no-show or cancelled bookings can receive a rebook prompt." };
  }

  const today = todayIso();
  const nowHHMM = dublinHHMM(new Date(nowMs));
  const replacement = findEligibleReplacement(
    row.clientId,
    {
      sessionId: row.sessionId,
      name: row.sessionName,
      date: row.sessionDate,
      startTime: row.startTime,
    },
    today,
    nowHHMM,
  );
  if (!replacement) {
    return { ok: false, error: "No open replacement classes found later today or tomorrow." };
  }

  const token = signRebookToken({
    tid: tenantId,
    cid: row.clientId,
    sid: replacement.sessionId,
    bid: row.bookingId,
  });
  const baseUrl = clientAppBaseUrl(tenantId);
  const rebookUrl = token
    ? `${baseUrl}/app/rebook?token=${encodeURIComponent(token)}`
    : `${baseUrl}/app/timetable`;

  const profile = getBusinessProfileForTenant(tenantId);
  const businessName = profile.businessName;
  const accent = getThemeForTenant(tenantId).accent;
  const copy = buildRecoveryMessage({
    firstName: row.firstName,
    missedName: row.sessionName,
    missedTime: row.startTime,
    replacement,
    businessName,
    rebookUrl,
  });
  const replacementLabel = `${replacement.sameDay ? "Today" : "Tomorrow"} ${replacement.startTime} · ${replacement.name}`;

  // Prefer WhatsApp if configured and the member has a phone; otherwise email.
  if (row.phone && row.phone.trim().length >= 5 && isWhatsAppConfiguredForTenant(tenantId)) {
    try {
      await sendReply({
        to: { type: "client", id: row.clientId },
        on: "whatsapp",
        text: copy.text,
        by: "automation",
      });
      db.insert(automationLog)
        .values({
          triggerKey: TRIGGER_KEY,
          triggerName: "Missed-class 1-tap recovery",
          channel: "whatsapp",
          subject: copy.subject,
          sentTo: dedupeKey,
          status: "sent",
          sentAt: new Date(nowMs),
        })
        .run();
      await logActivity("class.missed_recovery_sent", `Sent WhatsApp rebook prompt (${replacementLabel})`, {
        clientId: row.clientId,
      });
      return { ok: true, channel: "whatsapp", replacementLabel };
    } catch (err) {
      console.warn(`[missedRecovery] WhatsApp failed for client #${row.clientId}; trying email:`, err);
    }
  }

  if (row.email && row.email.includes("@")) {
    const bodyHtml = `
      ${textToParagraphs(`Hi ${row.firstName || "there"},\n\nSorry we missed you at ${row.startTime.slice(0, 5)} ${row.sessionName}. There is still space in ${replacement.sameDay ? "today's" : "tomorrow's"} ${replacement.startTime} ${replacement.name} if you'd like to jump in.`)}
      <p style="margin:0 0 22px;">
        <a href="${rebookUrl}" style="display:inline-block;background:${accent};color:#0a0a0c;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:8px;font-size:14px;">${escapeHtml(copy.ctaLabel)}</a>
      </p>
      <p style="margin:0;font-size:13px;color:#6b7280;">One tap reserves your spot immediately.</p>`;
    const html = runWithTenant(tenantId, () =>
      renderEmailShell({
        businessName,
        accent,
        heading: copy.subject,
        bodyHtml,
        footer: `Sent by ${businessName}.`,
      }),
    );

    let res = isEmailConfiguredForTenant(tenantId)
      ? await sendEmailForTenant(tenantId, { to: row.email, subject: copy.subject, html })
      : { ok: false as const, error: "not_configured" };
    if (!res.ok) {
      res = await sendPlatformEmail({
        to: row.email,
        subject: copy.subject,
        html,
        fromName: businessName,
        replyTo: profile.email || undefined,
      });
    }
    db.insert(automationLog)
      .values({
        triggerKey: TRIGGER_KEY,
        triggerName: "Missed-class 1-tap recovery",
        channel: "email",
        subject: copy.subject,
        sentTo: dedupeKey,
        status: res.ok ? "sent" : "failed",
        sentAt: new Date(nowMs),
      })
      .run();
    if (!res.ok) return { ok: false, error: res.error };
    await logActivity("class.missed_recovery_sent", `Emailed rebook prompt (${replacementLabel})`, {
      clientId: row.clientId,
    });
    return { ok: true, channel: "email", replacementLabel };
  }

  return { ok: false, error: "This member has no reachable WhatsApp or email on file." };
}

/**
 * Called by the minute dispatch ticker inside `runWithTenant(tenantId, ...)`.
 * Sends a friendly 1-tap rebook prompt ~2 hours after a no-show (daytime only,
 * deduplicated per booking, fast no-op on non-timetable tenants).
 */
export async function dispatchMissedClassRecovery(
  tenantId: number,
  nowMs: number = Date.now(),
): Promise<number> {
  if (getSchedulingModeForTenant(tenantId) !== "timetable") return 0;
  if (!isModuleOn(getFeatureFlagsForTenant(tenantId), "timetable")) return 0;
  if (!isMissedClassRecoveryEnabled()) return 0;

  // Daytime guard: 08:00–21:00 Europe/Dublin only.
  const hour = Number(dublinHHMM(new Date(nowMs)).slice(0, 2));
  if (hour < 8 || hour >= 21) return 0;

  const today = todayIso();
  const candidates = db
    .select({
      bookingId: sessionBookings.id,
      sessionDate: classSessions.date,
      startTime: classSessions.startTime,
    })
    .from(sessionBookings)
    .innerJoin(classSessions, eq(classSessions.id, sessionBookings.sessionId))
    .where(and(eq(sessionBookings.status, "no_show"), eq(classSessions.date, today)))
    .all();

  if (candidates.length === 0) return 0;

  let sent = 0;
  for (const c of candidates) {
    if (!isMissedRecoveryDue({ sessionDate: c.sessionDate, sessionStartTime: c.startTime, nowMs })) {
      continue;
    }
    const res = await sendMissedClassRecovery(tenantId, c.bookingId, { nowMs });
    if (res.ok) sent += 1;
  }
  return sent;
}
