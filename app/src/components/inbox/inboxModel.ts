import { inUnreadView } from "@/lib/inbox/emailDisplay";
import type { InboxChannel, InboxItem } from "@/lib/inbox/unified";

export type InboxSubFilter = "all" | "needs" | "unread";

export type MacroTimeGroup =
  | "Today"
  | "Yesterday"
  | "Last 7 days"
  | "Earlier this month"
  | "Last month"
  | "Earlier";

export const MACRO_GROUP_ORDER: readonly MacroTimeGroup[] = [
  "Today",
  "Yesterday",
  "Last 7 days",
  "Earlier this month",
  "Last month",
  "Earlier",
];

const TZ = "Europe/Dublin";
const DAY_MS = 86_400_000;

function dublinParts(ms: number): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(ms));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return { year: get("year"), month: get("month"), day: get("day") };
}

/**
 * Group inbox timestamps into Macro's exact chronological headings
 * (Today, Yesterday, Last 7 days, Earlier this month, Last month, Earlier).
 */
export function macroTimeGroup(ms: number, now = Date.now()): MacroTimeGroup {
  if (!ms) return "Earlier";
  const a = dublinParts(ms);
  const b = dublinParts(now);
  if (a.year === b.year && a.month === b.month && a.day === b.day) return "Today";

  const y = dublinParts(now - DAY_MS);
  if (a.year === y.year && a.month === y.month && a.day === y.day) return "Yesterday";

  if (now - ms >= 0 && now - ms < 7 * DAY_MS) return "Last 7 days";

  if (a.year === b.year && a.month === b.month) return "Earlier this month";

  const prevMonthYear = b.month === 1 ? b.year - 1 : b.year;
  const prevMonth = b.month === 1 ? 12 : b.month - 1;
  if (a.year === prevMonthYear && a.month === prevMonth) return "Last month";

  return "Earlier";
}

/**
 * True when an item belongs in the combined primary Inbox (incoming and two-way
 * conversations across Email, WhatsApp, Messenger, Instagram, and Google reviews).
 * Pure one-way outbound automated reminders and follow-up drips live cleanly in
 * Sent (and channel / All messages views) instead of crowding Inbox.
 */
export function isInboxItem(i: InboxItem): boolean {
  if (i.bucket !== "people") return false;
  if (i.type === "sent") return false;
  if (i.hasInbound === false && !i.unread && !i.needsReply) {
    return false;
  }
  if (i.hasInbound === undefined && i.type === "email" && i.outbound && i.messageCount <= 1 && !i.unread && !i.needsReply) {
    return false;
  }
  return true;
}

export function isSentItem(i: InboxItem): boolean {
  return i.type === "sent" || i.outbound;
}

export interface InboxViewDef {
  key: string;
  label: string;
  channel?: InboxChannel;
  test: (i: InboxItem) => boolean;
  /** Count every matching item (e.g. Unread / Needs reply) instead of unread-only. */
  countAll?: boolean;
  /** Suppress the rail badge altogether (e.g. Sent). */
  hideCount?: boolean;
}

export const MACRO_PRIMARY_VIEWS: readonly InboxViewDef[] = [
  { key: "inbox", label: "Inbox", test: isInboxItem },
  { key: "unread", label: "Unread", test: inUnreadView, countAll: true },
  { key: "needs", label: "Needs reply", test: (i) => i.needsReply, countAll: true },
  { key: "sent", label: "Sent", test: isSentItem, hideCount: true },
];

export const MACRO_LIBRARY_VIEWS: readonly InboxViewDef[] = [
  { key: "all", label: "All messages", test: () => true },
  { key: "notifications", label: "Notifications", test: (i) => i.bucket === "notifications" },
  { key: "promotions", label: "Promotions", test: (i) => i.bucket === "promotions" },
];

export const MACRO_CHANNEL_VIEWS: readonly InboxViewDef[] = (
  [
    ["email", "Email"],
    ["whatsapp", "WhatsApp"],
    ["messenger", "Messenger"],
    ["instagram", "Instagram"],
    ["google", "Google reviews"],
  ] as const
).map(([channel, label]) => ({
  key: channel,
  label,
  channel,
  test: (i: InboxItem) => i.channel === channel && i.bucket === "people",
}));

export const MACRO_ALL_VIEWS: readonly InboxViewDef[] = [
  ...MACRO_PRIMARY_VIEWS,
  ...MACRO_LIBRARY_VIEWS,
  ...MACRO_CHANNEL_VIEWS,
];

export function matchesSearch(i: InboxItem, query: string): boolean {
  const trimmed = query.trim();
  if (!trimmed) return true;
  const hay = `${i.name} ${i.address ?? ""} ${i.subject ?? ""} ${i.snippet}`.toLowerCase();
  return trimmed
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w));
}

export function filterInboxItems(
  items: readonly InboxItem[],
  opts: {
    viewKey: string;
    subFilter?: InboxSubFilter;
    query?: string;
  },
): InboxItem[] {
  const q = (opts.query ?? "").trim();
  if (q) {
    return items.filter((i) => matchesSearch(i, q));
  }
  const view = MACRO_ALL_VIEWS.find((v) => v.key === opts.viewKey) ?? MACRO_PRIMARY_VIEWS[0]!;
  let list = items.filter(view.test);
  if (opts.viewKey === "inbox") {
    if (opts.subFilter === "needs") list = list.filter((i) => i.needsReply);
    else if (opts.subFilter === "unread") list = list.filter((i) => i.unread);
  }
  return list;
}
