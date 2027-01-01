import "server-only";

import { createEvent, deleteEvent, updateEvent } from "@/lib/calendar";
import { runWithTenant } from "@/lib/db/tenant";
import { sendCallInviteEmails } from "./inviteEmail";
import {
  listDueCallReminders,
  markCallReminderSent,
  updateCallForTenant,
} from "./store";
import type { VideoCallRecord } from "./model";

function dublinDateParts(ms: number): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Dublin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date(ms));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  const hour = get("hour") === "24" ? "00" : get("hour");
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    time: `${hour}:${get("minute")}`,
  };
}

/** Create or update the matching Adonis Calendar/Diary entry for a scheduled call. Fail-soft. */
export function syncCallToDiary(input: {
  call: VideoCallRecord;
  joinUrl: string;
  userId?: number;
}): number | null {
  const { call, joinUrl, userId } = input;
  if (!call.scheduledFor) return call.calendarEventId;
  const durationMs = Math.max(15, call.durationMin ?? 30) * 60_000;
  const start = dublinDateParts(call.scheduledFor);
  const end = dublinDateParts(call.scheduledFor + durationMs);
  const descLines = [
    call.description ? call.description : null,
    call.invitedEmails.length > 0 ? `Invited: ${call.invitedEmails.join(", ")}` : null,
    `Join link: ${joinUrl}`,
  ].filter(Boolean);

  try {
    const payload = {
      title: `Call: ${call.title}`,
      description: descLines.join("\n"),
      date: start.date,
      startTime: start.time,
      endTime: end.time,
      allDay: false,
      location: joinUrl,
      color: "#5b95ff",
    };

    if (call.calendarEventId) {
      updateEvent(call.calendarEventId, payload);
      return call.calendarEventId;
    }
    const id = createEvent(payload, userId);
    updateCallForTenant(call.tenantId, call.code, { calendarEventId: id });
    return id;
  } catch (err) {
    console.warn("[calls] diary sync skipped:", err);
    return call.calendarEventId;
  }
}

/** Remove the linked Diary entry when a scheduled call is cancelled/deleted. Fail-soft. */
export function removeCallFromDiary(calendarEventId: number | null): void {
  if (!calendarEventId) return;
  try {
    deleteEvent(calendarEventId);
  } catch (err) {
    console.warn("[calls] diary delete skipped:", err);
  }
}

/** Dispatch 15-minute email reminders for scheduled calls across all tenants. */
export async function dispatchDueCallReminders(baseUrl: string): Promise<number> {
  const due = listDueCallReminders(Date.now());
  if (due.length === 0) return 0;

  let sentCalls = 0;
  const cleanBase = baseUrl.replace(/\/+$/, "");

  for (const call of due) {
    // Mark first so a transient retry never double-emails participants.
    markCallReminderSent(call.tenantId, call.code, Date.now());
    const recipients = Array.from(
      new Set(
        [call.hostEmail, ...call.invitedEmails]
          .map((e) => e.trim().toLowerCase())
          .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)),
      ),
    );
    if (recipients.length === 0) continue;

    try {
      await runWithTenant(call.tenantId, async () => {
        const joinUrl = `${cleanBase}/meet/${call.code}`;
        const res = await sendCallInviteEmails({
          tenantId: call.tenantId,
          call,
          emails: recipients,
          senderName: call.hostName,
          senderEmail: call.hostEmail,
          joinUrl,
          kind: "reminder",
        });
        if (res.sent > 0) sentCalls++;
      });
    } catch (err) {
      console.error(`[calls] reminder failed for ${call.code}:`, err);
    }
  }
  return sentCalls;
}
