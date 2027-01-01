/**
 * Pure RFC 5545 .ics calendar invite builder + Google Calendar deep-link helper
 * for scheduled Adonis Calls. Safe on both server and client.
 */

export interface CallInviteCalendarInput {
  code: string;
  title: string;
  description?: string;
  businessName: string;
  hostName: string;
  hostEmail?: string;
  joinUrl: string;
  scheduledFor: number;
  durationMin?: number | null;
  attendees?: string[];
}

function formatIcsUtc(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${d.getUTCFullYear()}` +
    `${pad(d.getUTCMonth() + 1)}` +
    `${pad(d.getUTCDate())}T` +
    `${pad(d.getUTCHours())}` +
    `${pad(d.getUTCMinutes())}` +
    `${pad(d.getUTCSeconds())}Z`
  );
}

function escapeIcsText(raw: string): string {
  return raw
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

function cleanParam(raw: string): string {
  return raw.replace(/[\r\n":;]/g, " ").trim().slice(0, 120);
}

/** Build a standards-compliant .ics calendar invite (works in Gmail, Apple Calendar, Outlook). */
export function buildCallIcs(input: CallInviteCalendarInput): string {
  const durationMs = Math.max(15, input.durationMin ?? 30) * 60_000;
  const startUtc = formatIcsUtc(input.scheduledFor);
  const endUtc = formatIcsUtc(input.scheduledFor + durationMs);
  const stampUtc = formatIcsUtc(Date.now());
  const uid = `call-${input.code.toLowerCase()}@adonisagent.ie`;

  const descParts = [
    `Join video call: ${input.joinUrl}`,
    input.description?.trim() ? `\n${input.description.trim()}` : "",
    `\nHosted by ${input.hostName} (${input.businessName}) via Adonis Calls. No account required.`,
  ].filter(Boolean);

  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//AdonisAgent//Adonis Calls//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:REQUEST",
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTAMP:${stampUtc}`,
    `DTSTART:${startUtc}`,
    `DTEND:${endUtc}`,
    `SUMMARY:${escapeIcsText(input.title.trim() || "Video Call")}`,
    `DESCRIPTION:${escapeIcsText(descParts.join("\n"))}`,
    `LOCATION:${escapeIcsText(input.joinUrl)}`,
    `URL:${input.joinUrl}`,
    "STATUS:CONFIRMED",
  ];

  if (input.hostEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.hostEmail.trim())) {
    lines.push(`ORGANIZER;CN="${cleanParam(input.hostName || input.businessName)}":mailto:${input.hostEmail.trim()}`);
  }

  for (const email of input.attendees ?? []) {
    const clean = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) continue;
    lines.push(`ATTENDEE;ROLE=REQ-PARTICIPANT;RSVP=TRUE:mailto:${clean}`);
  }

  lines.push(
    "BEGIN:VALARM",
    "TRIGGER:-PT15M",
    "ACTION:DISPLAY",
    `DESCRIPTION:${escapeIcsText(`${input.title.trim() || "Video Call"} starts in 15 minutes`)}`,
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
  );

  return `${lines.join("\r\n")}\r\n`;
}

/** Direct "Add to Google Calendar" URL with join link & notes prefilled. */
export function buildGoogleCalendarUrl(input: CallInviteCalendarInput): string {
  const durationMs = Math.max(15, input.durationMin ?? 30) * 60_000;
  const startUtc = formatIcsUtc(input.scheduledFor);
  const endUtc = formatIcsUtc(input.scheduledFor + durationMs);
  const details = [
    `Join video call: ${input.joinUrl}`,
    input.description?.trim() ? `\n${input.description.trim()}` : "",
    `\nHosted by ${input.hostName} (${input.businessName})`,
  ]
    .filter(Boolean)
    .join("\n");

  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: input.title.trim() || "Video Call",
    dates: `${startUtc}/${endUtc}`,
    details,
    location: input.joinUrl,
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}
