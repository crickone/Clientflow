/**
 * One enquiry, two cards. A Meta lead ad sends the form as a lead (leadgen)
 * and, seconds later, the same answers as a Messenger message to the Page.
 * Both used to become a lead on the board. This is the rule that says two
 * leads are the same enquiry: the same email (any case, trimmed) or the same
 * phone (normalised the way inbound WhatsApp is matched, Irish default), and
 * the other lead came in during the last 24 hours. An older lead with the
 * same details (an old GoHighLevel import, a client from last year) is a
 * separate enquiry and is never merged into. When several match, the newest
 * wins.
 *
 * Pure: no DB, so it runs under the plain test runner.
 */
import { normalizePhone } from "@/lib/whatsapp/phone";

export const SAME_ENQUIRY_WINDOW_MS = 24 * 60 * 60 * 1000;

/** The leads a Messenger or Instagram form copy comes in as. */
export const DM_LEAD_SOURCES = ["messenger", "instagram"] as const;

export interface EnquiryContact {
  email?: string | null;
  phone?: string | null;
}

export interface EnquiryCandidate {
  id: number;
  email: string | null;
  phone: string | null;
  inboxOnly: boolean;
  createdAt: Date | number;
  source: string | null;
}

export interface SameEnquiryOptions {
  now: number;
  /** Also match Inbox-only conversations. Default: only leads on the board. */
  includeInboxOnly?: boolean;
  /** Only leads from these sources. Default: any source. */
  sources?: readonly string[];
  /** Never match this lead (the one being compared). */
  excludeId?: number;
}

/** An email to compare: trimmed, lower case, "" when it is not an address. */
export function emailKey(raw: string | null | undefined): string {
  const s = (raw ?? "").trim().toLowerCase();
  return s.includes("@") ? s : "";
}

/** A phone to compare: E.164 digits, "" when too short to be a number. */
export function phoneKey(raw: string | null | undefined): string {
  const digits = normalizePhone(raw);
  return digits.length >= 7 ? digits : "";
}

function ms(v: Date | number): number {
  return v instanceof Date ? v.getTime() : v;
}

/** The lead that is the same enquiry as `want`, or null. */
export function sameEnquiryLead<T extends EnquiryCandidate>(want: EnquiryContact, candidates: readonly T[], opts: SameEnquiryOptions): T | null {
  const email = emailKey(want.email);
  const phone = phoneKey(want.phone);
  if (!email && !phone) return null;
  let best: T | null = null;
  for (const c of candidates) {
    if (opts.excludeId != null && c.id === opts.excludeId) continue;
    if (c.inboxOnly && !opts.includeInboxOnly) continue;
    if (opts.sources && !opts.sources.includes(c.source ?? "")) continue;
    if (opts.now - ms(c.createdAt) > SAME_ENQUIRY_WINDOW_MS) continue;
    const same = (email !== "" && emailKey(c.email) === email) || (phone !== "" && phoneKey(c.phone) === phone);
    if (!same) continue;
    if (!best || ms(c.createdAt) > ms(best.createdAt) || (ms(c.createdAt) === ms(best.createdAt) && c.id > best.id)) best = c;
  }
  return best;
}
