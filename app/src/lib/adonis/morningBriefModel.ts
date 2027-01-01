import type { TodayCounts } from "./todayModel";

const dateTimeFmtCache = new Map<string, Intl.DateTimeFormat>();

function getDateTimeFmt(timeZone: string): Intl.DateTimeFormat {
  let fmt = dateTimeFmtCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    if (dateTimeFmtCache.size < 64) dateTimeFmtCache.set(timeZone, fmt);
  }
  return fmt;
}

/** Return local YYYY-MM-DD and HH:MM in the specified IANA timezone. */
export function localDateAndTime(
  nowMs: number,
  timeZone = "Europe/Dublin",
): { dateIso: string; hm: string } {
  const parts = getDateTimeFmt(timeZone).formatToParts(new Date(nowMs));

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  const hour = get("hour") === "24" ? "00" : get("hour");
  return {
    dateIso: `${get("year")}-${get("month")}-${get("day")}`,
    hm: `${hour}:${get("minute")}`,
  };
}

/**
 * Determine whether today's Morning Operations Brief is due to send.
 * Returns today's YYYY-MM-DD string if due, or null if not yet due or already sent.
 */
export function morningBriefDueDate(opts: {
  nowMs: number;
  timeZone?: string;
  sendTimeHm?: string;
  lastSentDate: string | null;
}): string | null {
  const tz = opts.timeZone || "Europe/Dublin";
  const targetHm = opts.sendTimeHm && /^\d{2}:\d{2}$/.test(opts.sendTimeHm) ? opts.sendTimeHm : "07:30";
  const { dateIso, hm } = localDateAndTime(opts.nowMs, tz);
  if (opts.lastSentDate === dateIso) return null;
  if (hm < targetHm) return null;
  return dateIso;
}

export interface MorningBriefDigestInput {
  businessName: string;
  dateIso: string;
  counts: TodayCounts;
  bookedToday: number;
  openSlotsToday: number;
  currencySymbol?: string;
  cockpitUrl: string;
}

/** Format a crisp, scannable plain-text Morning Operations Brief (zero emojis). */
export function formatMorningBriefMessage(input: MorningBriefDigestInput): string {
  const sym = input.currencySymbol ?? "€";
  const lines: string[] = [
    `ADONIS Morning Brief — ${input.businessName} (${input.dateIso})`,
    "",
  ];

  const inboxParts: string[] = [];
  if (input.counts.leadsWaiting > 0) {
    inboxParts.push(
      `${input.counts.leadsWaiting} lead${input.counts.leadsWaiting === 1 ? "" : "s"} waiting for a reply`,
    );
  }
  if (input.counts.draftsToApprove > 0) {
    inboxParts.push(
      `${input.counts.draftsToApprove} draft${input.counts.draftsToApprove === 1 ? "" : "s"} waiting for approval`,
    );
  }
  lines.push(`- Inbox: ${inboxParts.length > 0 ? inboxParts.join(", ") : "All clear"}`);

  if (input.bookedToday > 0 || input.openSlotsToday > 0) {
    lines.push(
      `- Today's schedule: ${input.bookedToday} booked, ${input.openSlotsToday} open slot${input.openSlotsToday === 1 ? "" : "s"}`,
    );
  }

  if (input.counts.salesCents !== null && input.counts.salesCount !== null) {
    const amt = (input.counts.salesCents / 100).toLocaleString("en-IE", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    });
    lines.push(
      `- Sales this week: ${sym}${amt} (${input.counts.salesCount} order${input.counts.salesCount === 1 ? "" : "s"})`,
    );
  }

  lines.push("");
  lines.push(`Open cockpit: ${input.cockpitUrl}`);
  return lines.join("\n");
}
