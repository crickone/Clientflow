import { inUnreadView } from "@/lib/inbox/emailDisplay";
import type { InboxChannel, InboxItem } from "@/lib/inbox/unified";

export type InboxSubFilter = "priority" | "people" | "receipts" | "other";
export type EmailSubFilter = "regular" | "bulk" | "receipts" | "other" | "all";
export type StreamSubFilter = "all" | "regular" | "bulk";
export type PrioritySortMode = "date" | "score";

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
 * Group inbox timestamps into Macro's chronological headings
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
 * True for outbound-only bulk broadcasts, automated nurture drips, and
 * system-sent transactional emails (with no human reply on the thread).
 */
export function isBulkAutoItem(i: InboxItem): boolean {
  return Boolean(i.isBulkAuto);
}

/**
 * True for regular 1-to-1 human emails (incoming real people, manual outbound
 * emails, and any thread where a contact replied to an automated email).
 */
export function isRegularEmailItem(i: InboxItem): boolean {
  return i.channel === "email" && i.bucket === "people" && !isBulkAutoItem(i);
}

/** True for outbound bulk/automated email threads. */
export function isBulkEmailItem(i: InboxItem): boolean {
  return i.channel === "email" && isBulkAutoItem(i);
}

/**
 * True when an item belongs in the combined real-people Inbox ("People"):
 * incoming and two-way conversations across Email, WhatsApp, Messenger,
 * Instagram, and Google reviews. Pure one-way outbound automated reminders and
 * follow-up drips live cleanly in Sent instead of crowding Inbox.
 */
export function isInboxItem(i: InboxItem): boolean {
  if (i.bucket !== "people") return false;
  if (i.type === "sent" || isBulkAutoItem(i)) return false;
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

const RECEIPT_SUBJECT_RE =
  /\b(payment receipt|tax invoice|vat invoice|your receipt|receipt from|receipt for|payment received|payment confirmation|payment succeeded|your invoice|invoices?\b|invoice\s*#?\s*\d+|credit note|billing statement|order confirmation|purchase confirmation|payout|direct debit (?:payment|receipt|confirmation|collected)|transaction receipt|your bill is ready|new bill|statement ready|remittance|refund processed|refund confirmation|charge succeeded)\b/i;

const RECEIPT_SNIPPET_RE =
  /\b(receipt for your payment|amount paid|total paid|payment received|payment of\s*[€$£]|invoice\s*#\s*[a-z0-9-]+|vat invoice|billing statement|direct debit payment|has been charged|payout of\s*[€$£]|thank you for your payment|payment confirmation|e-?invoice|latest invoices)\b/i;

const NOT_RECEIPT_RE =
  /\b(payment failed|failed payment|payment (?:was )?declined|card (?:was )?declined|payment unsuccessful|unable to (?:process|charge|collect)|could not (?:be )?charged|charge failed|direct debit (?:failed|cancelled|rejected|bounced)|set up direct debit|mandate cancelled|payment overdue|past due|action required|update your payment|update payment method|expiring card|card expiring|subscription cancelled|membership cancelled|failed to renew|renewal failed|payment retry|retry payment|has failed)\b/i;

const RECEIPT_LOCAL_RE =
  /^(?:receipts?|invoices?|billing|payments?|payouts?|remittance|accounts?payable|finance|orders?)(?:[-_.+].*)?$/i;

const RECEIPT_PROCESSOR_DOMAINS =
  /(?:^|\.)(?:stripe\.com|gocardless\.com|paypal\.(?:com|ie|co\.uk)|sumup\.com|square\.com|squareup\.com|revolut\.com|wise\.com|xero\.com|intuit\.com|quickbooks\.com|paddle\.com|chargebee\.com|clover\.com|worldpay\.com|elavon\.com|flogas\.ie|electricireland\.ie|bordgais\.ie|vodafone\.ie|eir\.ie|three\.ie|aib\.ie|bankofireland\.com|ptsb\.ie|aws\.amazon\.com|vercel\.com|railway\.app|google\.com|apple\.com|meta\.com|facebookmail\.com)$/i;

const RECEIPT_PAYMENT_WORD_RE =
  /\b(receipt|invoice|bill|statement|payment|paid|payout|charged|refund|order|subscription|direct debit|renewal|total|amount|€\s?\d|\$\s?\d|£\s?\d)\b/i;

const PROMO_GUARD_RE =
  /\b(flash sale|%\s*off|black friday|unsubscribe from offers|promo code|discount code|free shipping|shop now)\b/i;

/**
 * True when an incoming email is an actual payment receipt, invoice, payout,
 * bill, or order confirmation. Explicitly excludes failed/declined payment
 * alerts, direct debit setup prompts, and promos.
 */
export function isReceiptItem(i: InboxItem): boolean {
  if (i.channel !== "email") return false;
  if (i.type === "sent" || i.hasInbound === false) return false;
  const subject = i.subject ?? "";
  const snippet = i.snippet ?? "";
  const combined = `${subject} ${snippet}`;
  if (NOT_RECEIPT_RE.test(combined)) return false;
  if (i.bucket === "promotions" && PROMO_GUARD_RE.test(combined)) return false;

  if (RECEIPT_SUBJECT_RE.test(subject)) return true;
  if (RECEIPT_SNIPPET_RE.test(snippet)) return true;

  const addr = (i.address ?? "").toLowerCase();
  const [local = "", domain = ""] = addr.split("@");
  if (RECEIPT_LOCAL_RE.test(local) && RECEIPT_PAYMENT_WORD_RE.test(combined)) {
    return true;
  }
  if (RECEIPT_PROCESSOR_DOMAINS.test(domain) && RECEIPT_PAYMENT_WORD_RE.test(combined)) {
    return true;
  }
  return false;
}

const AMOUNT_RE = /(?:€|£|\$)\s?\d{1,3}(?:,\d{3})*(?:\.\d{2})?|\b(?:EUR|GBP|USD)\s?\d{1,3}(?:,\d{3})*(?:\.\d{2})?\b/;

/** Extract a display currency amount from a receipt subject/snippet when present (e.g. "€120.00"). */
export function extractReceiptAmount(i: InboxItem): string | null {
  const m = AMOUNT_RE.exec(i.subject ?? "") ?? AMOUNT_RE.exec(i.snippet ?? "");
  return m ? m[0].replace(/\s+/g, "") : null;
}

/**
 * Other automated mail: newsletters, promos, and system notifications that are
 * not financial receipts.
 */
export function isOtherItem(i: InboxItem): boolean {
  if (isReceiptItem(i)) return false;
  return i.bucket === "notifications" || i.bucket === "promotions";
}

export type PriorityKind = "urgent" | "reply" | "review" | "followup" | "contact";
export type PriorityTone = "high" | "mid" | "low";

export interface PriorityMeta {
  kind: PriorityKind;
  label: string;
  score: number;
  /** 1..5 lit bars for the priority meter. */
  bars: 1 | 2 | 3 | 4 | 5;
  tone: PriorityTone;
}

const FOLLOWUP_WINDOW_MS = 14 * DAY_MS;

/**
 * True when a real-people thread belongs in the Priority queue: waiting on your
 * reply, unread, failed send, urgent AI priority, or a recent active
 * lead/client thread awaiting follow-up.
 */
export function isPriorityItem(i: InboxItem, now = Date.now()): boolean {
  if (!isInboxItem(i)) return false;
  if (i.failed || i.conv?.aiPriority === "high") return true;
  if (i.needsReply || i.unread) return true;
  if (i.outbound && i.contact && !i.contact.inboxOnly && now - i.at <= FOLLOWUP_WINDOW_MS) {
    return true;
  }
  return false;
}

const HIGH_INTENT_CATEGORIES = new Set(["new_lead", "booking", "cancellation", "complaint"]);

/**
 * Compute status pill, numeric priority score (15..99), and 5-bar urgency meter
 * deterministically from live Adonis signals.
 */
export function scorePriorityItem(i: InboxItem, now = Date.now()): PriorityMeta {
  let kind: PriorityKind;
  let label: string;

  if (i.failed || i.conv?.aiPriority === "high") {
    kind = "urgent";
    label = i.failed ? "Not sent" : "Urgent";
  } else if (i.type === "review" && i.needsReply) {
    kind = "review";
    label = "Reply needed";
  } else if (i.needsReply) {
    kind = "reply";
    label = "Reply needed";
  } else if (i.outbound) {
    kind = "followup";
    label = "Follow up";
  } else {
    kind = "contact";
    label = "Contact";
  }

  let score = 20;

  // Relationship value
  if (i.type === "review") score += 20;
  else if (i.contact?.type === "lead" && !i.contact.inboxOnly) score += 18;
  else if (i.contact?.type === "client") score += 14;
  else score += 6;

  // Action urgency
  if (i.needsReply) score += 26;
  if (i.unread) score += 14;
  if (i.failed) score += 22;
  if (i.conv?.aiPriority === "high") score += 22;
  else if (i.conv?.aiPriority === "normal") score += 8;
  if (i.conv?.aiCategory && HIGH_INTENT_CATEGORIES.has(i.conv.aiCategory)) {
    score += 10;
  }

  // Recency boost / gentle decay
  const age = Math.max(0, now - i.at);
  if (age <= DAY_MS) score += 14;
  else if (age <= 3 * DAY_MS) score += 10;
  else if (age <= 7 * DAY_MS) score += 5;
  else if (age <= 14 * DAY_MS) score += 1;
  else score -= 8;

  const clamped = Math.max(15, Math.min(99, Math.round(score)));
  const bars: 1 | 2 | 3 | 4 | 5 =
    clamped >= 80 ? 5 : clamped >= 65 ? 4 : clamped >= 48 ? 3 : clamped >= 32 ? 2 : 1;
  const tone: PriorityTone = clamped >= 65 ? "high" : clamped >= 42 ? "mid" : "low";

  return { kind, label, score: clamped, bars, tone };
}

export interface InboxViewDef {
  key: string;
  label: string;
  channel?: InboxChannel;
  test: (i: InboxItem) => boolean;
  /** Optional stricter predicate for the sidebar unread badge (e.g. Email counts only regular human unread). */
  badgeTest?: (i: InboxItem) => boolean;
  /** Count every matching item (e.g. Unread / Needs reply / Receipts) instead of unread-only. */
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
  { key: "receipts", label: "Receipts", test: isReceiptItem, countAll: true },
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
  test:
    channel === "email"
      ? (i: InboxItem) => i.channel === "email"
      : (i: InboxItem) => i.channel === channel && i.bucket === "people",
  badgeTest: channel === "email" ? isRegularEmailItem : undefined,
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
    emailFilter?: EmailSubFilter;
    streamFilter?: StreamSubFilter;
    prioritySort?: PrioritySortMode;
    query?: string;
    now?: number;
  },
): InboxItem[] {
  const now = opts.now ?? Date.now();
  const q = (opts.query ?? "").trim();
  if (q) {
    return items.filter((i) => matchesSearch(i, q));
  }
  if (opts.viewKey === "inbox") {
    const sub = opts.subFilter ?? "people";
    if (sub === "priority") {
      const list = items.filter((i) => isPriorityItem(i, now));
      if (opts.prioritySort === "score") {
        return [...list].sort(
          (a, b) => scorePriorityItem(b, now).score - scorePriorityItem(a, now).score || b.at - a.at,
        );
      }
      return list;
    }
    if (sub === "receipts") {
      return items.filter(isReceiptItem);
    }
    if (sub === "other") {
      return items.filter(isOtherItem);
    }
    return items.filter(isInboxItem);
  }

  if (opts.viewKey === "email") {
    const ef = opts.emailFilter ?? "regular";
    if (ef === "regular") return items.filter(isRegularEmailItem);
    if (ef === "bulk") return items.filter(isBulkEmailItem);
    if (ef === "receipts") return items.filter(isReceiptItem);
    if (ef === "other") return items.filter((i) => i.channel === "email" && isOtherItem(i));
    return items.filter((i) => i.channel === "email");
  }

  if (opts.viewKey === "all" || opts.viewKey === "sent") {
    const base = opts.viewKey === "sent" ? items.filter(isSentItem) : [...items];
    const sf = opts.streamFilter ?? "all";
    if (sf === "regular") return base.filter((i) => !isBulkAutoItem(i));
    if (sf === "bulk") return base.filter(isBulkAutoItem);
    return base;
  }

  const view = MACRO_ALL_VIEWS.find((v) => v.key === opts.viewKey) ?? MACRO_PRIMARY_VIEWS[0]!;
  return items.filter(view.test);
}
