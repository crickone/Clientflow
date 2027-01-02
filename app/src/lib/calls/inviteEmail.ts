import "server-only";

import { sendEmailForTenant, type EmailAttachment } from "@/lib/email";
import { buildCallIcs, buildGoogleCalendarUrl } from "./ics";
import { callTimeZoneForTenant, currentCallAdapters } from "./ports";
import { formatScheduledRange, type VideoCallRecord } from "./model";

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Send an instant or scheduled video-call invite email (with .ics attachment when scheduled). */
export async function sendCallInviteEmails(input: {
  tenantId: number;
  call: VideoCallRecord;
  emails: string[];
  senderName: string;
  senderEmail?: string;
  joinUrl: string;
  note?: string;
  kind?: "invite" | "reminder" | "rescheduled";
}): Promise<{ sent: number; lastError: string | null }> {
  const kind = input.kind ?? "invite";
  const { call, joinUrl, senderName } = input;
  const note = (input.note ?? call.description ?? "").trim().slice(0, 600);
  const timeZone = callTimeZoneForTenant(input.tenantId);
  const isScheduled = Boolean(call.scheduledFor);
  const slot = isScheduled
    ? formatScheduledRange(call.scheduledFor!, call.durationMin, timeZone)
    : null;
  const durLabel = call.durationMin ? `${call.durationMin} min` : "30 min";

  let subject: string;
  if (kind === "reminder") {
    subject = `Starting in 15 min: ${call.title}`;
  } else if (kind === "rescheduled" && slot) {
    subject = `Updated time: ${call.title} (${slot.dateLabel}, ${slot.timeRange})`;
  } else if (isScheduled && slot) {
    subject = `Call invite: ${call.title} (${slot.dateLabel}, ${slot.timeRange})`;
  } else {
    subject = `${senderName} invited you to a call: ${call.title}`;
  }

  const gcalUrl = isScheduled
    ? buildGoogleCalendarUrl({
        code: call.code,
        title: call.title,
        description: note,
        businessName: call.businessName,
        hostName: senderName,
        hostEmail: input.senderEmail || call.hostEmail,
        joinUrl,
        scheduledFor: call.scheduledFor!,
        durationMin: call.durationMin,
      })
    : null;

  const attachments: EmailAttachment[] | undefined =
    isScheduled && kind !== "reminder"
      ? [
          {
            filename: `${call.code}.ics`,
            mime: "text/calendar; charset=utf-8; method=REQUEST",
            content: Buffer.from(
              buildCallIcs({
                code: call.code,
                title: call.title,
                description: note,
                businessName: call.businessName,
                hostName: senderName,
                hostEmail: input.senderEmail || call.hostEmail,
                joinUrl,
                scheduledFor: call.scheduledFor!,
                durationMin: call.durationMin,
                attendees: input.emails,
              }),
              "utf8",
            ),
          },
        ]
      : undefined;

  const introText =
    kind === "reminder"
      ? `Your video call "${call.title}" with ${senderName} (${call.businessName}) starts in 15 minutes.`
      : kind === "rescheduled"
        ? `${senderName} (${call.businessName}) updated the time for "${call.title}".`
        : isScheduled
          ? `${senderName} (${call.businessName}) scheduled a video call with you. No account is required.`
          : `${senderName} (${call.businessName}) invited you to join a live video call. No account is required.`;

  const text = [
    introText,
    slot ? `When: ${slot.dateLabel} · ${slot.timeRange} (${durLabel}, ${timeZone})` : "",
    note ? `\n${note}\n` : "",
    `Join the call: ${joinUrl}`,
    gcalUrl ? `Add to Google Calendar: ${gcalUrl}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const html = `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#111827;">
      <p style="font-size:13px;color:#6b7280;margin:0 0 8px;">${escapeHtml(call.businessName)} · Adonis Calls</p>
      <h2 style="font-size:21px;margin:0 0 12px;color:#111827;">${escapeHtml(call.title)}</h2>
      <p style="font-size:15px;line-height:1.55;margin:0 0 16px;color:#374151;">${escapeHtml(introText)}</p>
      ${
        slot
          ? `<div style="margin:0 0 18px;padding:12px 14px;border:1px solid #e5e7eb;border-radius:10px;background:#f9fafb;">
              <div style="font-size:14px;font-weight:600;color:#111827;">${escapeHtml(slot.dateLabel)}</div>
              <div style="font-size:13.5px;color:#4b5563;margin-top:2px;">${escapeHtml(slot.timeRange)} (${escapeHtml(durLabel)})</div>
            </div>`
          : ""
      }
      ${
        note
          ? `<p style="font-size:14px;line-height:1.5;margin:0 0 20px;padding:12px 14px;background:#f3f4f6;border-radius:8px;color:#1f2937;white-space:pre-wrap;">${escapeHtml(note)}</p>`
          : ""
      }
      <div style="margin:0 0 16px;">
        <a href="${escapeHtml(joinUrl)}" style="display:inline-block;background:#111827;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:11px 22px;border-radius:999px;">
          Join call
        </a>
        ${
          gcalUrl
            ? `<a href="${escapeHtml(gcalUrl)}" style="display:inline-block;margin-left:10px;border:1px solid #d1d5db;color:#111827;text-decoration:none;font-size:13.5px;font-weight:500;padding:10px 16px;border-radius:999px;">Add to Google Calendar</a>`
            : ""
        }
      </div>
      <p style="font-size:12px;color:#6b7280;margin:18px 0 0;">Or copy this link: <a href="${escapeHtml(joinUrl)}" style="color:#2563eb;">${escapeHtml(joinUrl)}</a></p>
      ${attachments ? `<p style="font-size:12px;color:#9ca3af;margin:6px 0 0;">Calendar invite (.ics) attached for Apple Calendar, Outlook, and Google Calendar.</p>` : ""}
    </div>
  `;

  const sendEmail = currentCallAdapters().sendEmail ?? sendEmailForTenant;
  let sent = 0;
  let lastError: string | null = null;
  for (const to of input.emails) {
    const res = await sendEmail(input.tenantId, {
      to,
      subject,
      text,
      html,
      ...(attachments ? { attachments } : {}),
    });
    if (res.ok) sent++;
    else lastError = res.error ?? "Email send failed";
  }

  return { sent, lastError };
}
