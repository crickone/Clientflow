/**
 * Pure calendar grid and Irish-time formatting model for a campaign kit's
 * schedule view (/marketing/campaigns/[id]). Zero DB or React imports so
 * every date boundary and month layout rule is unit tested directly.
 */

export type CalendarItemKind =
  | "email"
  | "social"
  | "blog"
  | "google_post"
  | "ads"
  | "landing_page"
  | "offer"
  | "video_script";

export type CalendarItemStatus = "scheduled" | "live" | "unscheduled" | "failed" | "draft";

export type CalendarSocialChannel = "facebook" | "instagram" | "google";

export interface CampaignCalendarItem {
  key: string;
  assetId: number | null;
  kind: CalendarItemKind;
  title: string;
  subtitle: string;
  status: CalendarItemStatus;
  /** Exact epoch ms when scheduled or sent/published; null for date-only markers or unscheduled assets. */
  whenMs: number | null;
  /** YYYY-MM-DD in Europe/Dublin; null when unscheduled. */
  dateIso: string | null;
  /** HH:mm in Europe/Dublin (24-hour); null for all-day markers or unscheduled assets. */
  timeLabel: string | null;
  channels: CalendarSocialChannel[];
  error: string | null;
  /** Whether the operator can schedule, reschedule, or unschedule this item inline. */
  schedulable: boolean;
  /** Existing scheduled_posts.id when editing/cancelling a booked social post. */
  scheduledPostId: number | null;
  /** Underlying external record id (email_campaigns.id, carousel_sets.id, blog_posts.id). */
  externalId: number | null;
  /** Site id for blog_posts scheduling. */
  siteId: number | null;
  preview: {
    subject?: string | null;
    bodyText: string;
    slideImages?: string[];
    editHref: string | null;
    editLabel: string | null;
    publicUrl?: string | null;
  };
}

export interface CalendarDayCell {
  dateIso: string;
  dayNumber: number;
  inMonth: boolean;
  isToday: boolean;
  inCampaignWindow: boolean;
  isCampaignStart: boolean;
  isCampaignEnd: boolean;
  items: CampaignCalendarItem[];
}

export interface CalendarMonthGrid {
  year: number;
  /** 1-12 */
  month: number;
  label: string;
  weeks: CalendarDayCell[][];
}

const DUBLIN = "Europe/Dublin";

const dublinParts = (ms: number) => {
  const parts = new Intl.DateTimeFormat("en-IE", {
    timeZone: DUBLIN,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(new Date(ms));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour"),
    minute: get("minute"),
  };
};

/** YYYY-MM-DD in Irish local time. */
export function dublinDateIso(ms: number): string {
  const p = dublinParts(ms);
  return `${p.year}-${p.month}-${p.day}`;
}

/** HH:mm (24h) in Irish local time. */
export function dublinTimeHm(ms: number): string {
  const p = dublinParts(ms);
  return `${p.hour}:${p.minute}`;
}

/** YYYY-MM-DDTHH:mm in Irish local time (for <input type="datetime-local">). */
export function dublinInputValue(ms: number): string {
  const p = dublinParts(ms);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** Compact Irish-time date & time label, e.g. "Fri 4 Dec, 10:00". */
export function formatDublinShort(ms: number): string {
  return new Intl.DateTimeFormat("en-IE", {
    timeZone: DUBLIN,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(ms));
}

export function isIsoDate(s: string | null | undefined): s is string {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

/** Pick the opening month for a campaign calendar: campaign start -> first dated item -> today (Dublin). */
export function initialCalendarMonth(
  campaign: { startsOn: string | null },
  items: Pick<CampaignCalendarItem, "dateIso">[],
  nowMs: number = Date.now(),
): { year: number; month: number } {
  if (isIsoDate(campaign.startsOn)) {
    return { year: Number(campaign.startsOn.slice(0, 4)), month: Number(campaign.startsOn.slice(5, 7)) };
  }
  const dated = items
    .map((i) => i.dateIso)
    .filter(isIsoDate)
    .sort();
  if (dated.length > 0) {
    return { year: Number(dated[0]!.slice(0, 4)), month: Number(dated[0]!.slice(5, 7)) };
  }
  const today = dublinDateIso(nowMs);
  return { year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) };
}

export function shiftCalendarMonth(year: number, month: number, delta: number): { year: number; month: number } {
  const total = year * 12 + (month - 1) + delta;
  return {
    year: Math.floor(total / 12),
    month: ((total % 12) + 12) % 12 + 1,
  };
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function toIsoUtc(d: Date): string {
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

const KIND_ORDER: Record<CalendarItemKind, number> = {
  ads: 0,
  email: 1,
  social: 2,
  google_post: 3,
  blog: 4,
  landing_page: 5,
  offer: 6,
  video_script: 7,
};

function compareDayItems(a: CampaignCalendarItem, b: CampaignCalendarItem): number {
  const aMs = a.whenMs ?? -1;
  const bMs = b.whenMs ?? -1;
  if (aMs !== bMs) return aMs - bMs;
  const k = KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
  if (k !== 0) return k;
  return a.title.localeCompare(b.title);
}

/**
 * Build a Monday-first month grid with all dated items bucketed onto their
 * Irish-time date cells and the campaign's active window marked.
 */
export function buildMonthGrid(
  year: number,
  month: number,
  opts: {
    items: CampaignCalendarItem[];
    startsOn: string | null;
    endsOn: string | null;
    todayIso: string;
  },
): CalendarMonthGrid {
  const byDate = new Map<string, CampaignCalendarItem[]>();
  for (const item of opts.items) {
    if (!isIsoDate(item.dateIso)) continue;
    const list = byDate.get(item.dateIso) ?? [];
    list.push(item);
    byDate.set(item.dateIso, list);
  }
  for (const list of byDate.values()) list.sort(compareDayItems);

  const firstOfMonth = new Date(Date.UTC(year, month - 1, 1));
  const lastOfMonth = new Date(Date.UTC(year, month, 0));
  // JS getUTCDay(): Sun=0..Sat=6 -> Mon=0..Sun=6
  const leadDays = (firstOfMonth.getUTCDay() + 6) % 7;
  const totalDays = lastOfMonth.getUTCDate();
  const weekCount = Math.ceil((leadDays + totalDays) / 7);

  const start = isIsoDate(opts.startsOn) ? opts.startsOn : null;
  const end = isIsoDate(opts.endsOn) ? opts.endsOn : null;

  const weeks: CalendarDayCell[][] = [];
  for (let w = 0; w < weekCount; w++) {
    const row: CalendarDayCell[] = [];
    for (let d = 0; d < 7; d++) {
      const offset = w * 7 + d - leadDays;
      const cellDate = new Date(Date.UTC(year, month - 1, 1 + offset));
      const dateIso = toIsoUtc(cellDate);
      const inMonth = cellDate.getUTCFullYear() === year && cellDate.getUTCMonth() === month - 1;
      const inWindow =
        start && end
          ? dateIso >= start && dateIso <= end
          : start
            ? dateIso >= start
            : end
              ? dateIso <= end
              : false;
      row.push({
        dateIso,
        dayNumber: cellDate.getUTCDate(),
        inMonth,
        isToday: dateIso === opts.todayIso,
        inCampaignWindow: inWindow,
        isCampaignStart: Boolean(start && dateIso === start),
        isCampaignEnd: Boolean(end && dateIso === end),
        items: byDate.get(dateIso) ?? [],
      });
    }
    weeks.push(row);
  }

  const label = new Intl.DateTimeFormat("en-IE", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(firstOfMonth);

  return { year, month, label, weeks };
}

/**
 * Split undated items into ones the operator can schedule right now (emails,
 * social posts, blog posts) versus evergreen/reference assets (offer, landing
 * page, ad sets, video scripts).
 */
export function partitionUndatedItems(items: CampaignCalendarItem[]): {
  schedulable: CampaignCalendarItem[];
  evergreen: CampaignCalendarItem[];
} {
  const schedulable: CampaignCalendarItem[] = [];
  const evergreen: CampaignCalendarItem[] = [];
  for (const item of items) {
    if (isIsoDate(item.dateIso)) continue;
    if (item.schedulable) schedulable.push(item);
    else evergreen.push(item);
  }
  return { schedulable, evergreen };
}

/** Default Irish-time datetime-local string when scheduling an unscheduled asset (tomorrow 10:00 Dublin, or campaign start 10:00 if in future). */
export function defaultScheduleInput(startsOn: string | null, nowMs: number = Date.now()): string {
  const tomorrowIso = dublinDateIso(nowMs + 24 * 60 * 60 * 1000);
  if (isIsoDate(startsOn) && startsOn >= tomorrowIso) {
    return `${startsOn}T10:00`;
  }
  return `${tomorrowIso}T10:00`;
}
