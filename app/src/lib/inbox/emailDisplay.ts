/**
 * Pure helpers that turn stored email rows into something a person can scan:
 * a readable sender, decoded text, and which pile the message belongs in.
 * No I/O, so the server (inbox list) and tests share them.
 */

export type InboxBucket = "people" | "receipts" | "notifications" | "promotions";

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  hellip: "…",
  copy: "©",
  reg: "®",
  trade: "™",
  euro: "€",
  pound: "£",
  zwnj: "",
  zwj: "",
};

/**
 * Decode HTML entities left in snippets and subjects ("there&#39;s" →
 * "there's"). Unknown names are left as they are rather than guessed.
 */
export function decodeEntities(input: string): string {
  return input.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (match, ent: string) => {
    if (ent[0] === "#") {
      const hex = ent[1] === "x" || ent[1] === "X";
      const code = hex ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[ent.toLowerCase()] ?? match;
  });
}

/**
 * Split a raw From header into name and address. Uses the LAST "<...>" so a
 * display name that itself contains angle brackets ("noreply - legitfit < >")
 * does not swallow the address, which is what broke the old parser.
 */
export function splitAddress(raw: string): { name: string; email: string } {
  const s = raw.trim();
  const lt = s.lastIndexOf("<");
  const gt = s.lastIndexOf(">");
  if (lt !== -1 && gt > lt) {
    const email = s.slice(lt + 1, gt).trim().toLowerCase();
    if (email.includes("@")) {
      const name = s.slice(0, lt).trim().replace(/^"+|"+$/g, "").trim();
      return { name, email };
    }
  }
  return { name: "", email: s.replace(/^"+|"+$/g, "").trim().toLowerCase() };
}

/** Personal mailbox providers: the domain says nothing about who wrote. */
const FREEMAIL = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "hotmail.co.uk", "live.com", "live.ie", "msn.com",
  "yahoo.com", "yahoo.co.uk", "yahoo.ie", "icloud.com", "me.com", "mac.com", "aol.com", "eircom.net", "proton.me", "protonmail.com",
]);

/** Snippet text: entities decoded, invisible preheader padding removed, spaces collapsed. */
export function cleanSnippet(input: string): string {
  return decodeEntities(input)
    .replace(/[\u00ad\u034f\u200b-\u200f\u2060\ufeff]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const NOREPLY_WORDS = /\b(?:no[-_ ]?reply|do[-_ ]?not[-_ ]?reply|donotreply|mailer[-_ ]?daemon)\b/gi;
const SECOND_LEVEL = new Set(["co", "com", "org", "net", "gov", "ac", "edu"]);

/** "noreply@purchased-services.legitfit.com" → "Legitfit". */
export function brandFromDomain(email: string): string {
  const domain = email.split("@")[1] ?? "";
  const labels = domain.split(".").filter(Boolean);
  if (labels.length === 0) return "";
  let label = labels.length >= 2 ? labels[labels.length - 2] : labels[0];
  if (labels.length >= 3 && SECOND_LEVEL.has(label)) label = labels[labels.length - 3];
  return titleIfLower(label.replace(/[-_]+/g, " "));
}

function titleIfLower(s: string): string {
  if (s !== s.toLowerCase()) return s;
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * The name to show for a sender. Cleans quotes, stray brackets and "noreply"
 * noise; falls back to the brand in the domain when nothing human is left.
 * Also recovers rows stored before the parser fix, where the whole raw header
 * landed in the address field.
 */
export function displaySender(fromName: string | null, fromEmail: string | null): { name: string; email: string } {
  let name = (fromName ?? "").trim();
  let email = (fromEmail ?? "").trim();
  if (email.includes("<") || email.includes('"')) {
    const parsed = splitAddress(email);
    email = parsed.email;
    if (!name) name = parsed.name;
  }
  if (name.includes("@") && name.includes("<")) {
    const parsed = splitAddress(name);
    name = parsed.name;
    if (!email) email = parsed.email;
  }
  email = email.toLowerCase();

  let clean = name
    .replace(/<[^>]*>/g, " ")
    .replace(/[<>"]/g, " ")
    .replace(NOREPLY_WORDS, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–—|:·,]+|[\s\-–—|:·,]+$/g, "")
    .trim();
  const local = email.split("@")[0] ?? "";
  if (!clean || clean.includes("@") || clean.toLowerCase() === local) {
    const domain = email.split("@")[1] ?? "";
    clean = (FREEMAIL.has(domain) ? email : brandFromDomain(email)) || email || "Unknown sender";
  } else {
    clean = titleIfLower(clean);
  }
  return { name: clean, email };
}

const NOTIFY_LOCAL =
  /^(?:no[-_.]?reply|do[-_.]?not[-_.]?reply|donotreply|notifications?|notify|alerts?|mailer[-_.]?daemon|postmaster|bounces?|automated|system|receipts?|billing|invoices?|security|updates?|reminders?)(?:[-_.+].*)?$/i;
/** Machine words anywhere in the mailbox name ("failed-payments+acct_1x@stripe.com"). */
const NOTIFY_ANYWHERE = /(?:no[-_.]?reply|notification|receipt|invoice|payment|billing|mailer|bounce|automated)/i;
/** Senders that only ever send automated mail. */
const NOTIFY_DOMAINS = /(?:^|\.)(?:facebookmail\.com|stripe\.com|paypal\.(?:com|ie|co\.uk)|accounts\.google\.com|intercom-mail\.com|mailchimpapp\.com)$/i;

const REPLY_SUBJECT_RE = /^(?:re|fwd?):\s/i;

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
 * alerts, direct debit setup prompts, and promotional blasts.
 */
export function isInboundReceiptEmail(input: {
  fromEmail: string;
  subject?: string | null;
  snippet?: string | null;
  isPromotion?: boolean;
}): boolean {
  const subject = decodeEntities(input.subject ?? "");
  const snippet = cleanSnippet(input.snippet ?? "");
  const combined = `${subject} ${snippet}`;
  if (NOT_RECEIPT_RE.test(combined)) return false;
  if (input.isPromotion && PROMO_GUARD_RE.test(combined)) return false;

  if (RECEIPT_SUBJECT_RE.test(subject)) return true;
  if (RECEIPT_SNIPPET_RE.test(snippet)) return true;

  const addr = input.fromEmail.toLowerCase();
  const [local = "", domain = ""] = addr.split("@");
  if (RECEIPT_LOCAL_RE.test(local) && RECEIPT_PAYMENT_WORD_RE.test(combined)) {
    return true;
  }
  if (RECEIPT_PROCESSOR_DOMAINS.test(domain) && RECEIPT_PAYMENT_WORD_RE.test(combined)) {
    return true;
  }
  return false;
}

/**
 * System-sent automated outbound subjects (receipts, vouchers, booking
 * confirmations, lead auto-responders, auth emails). Combined with repeated
 * outbound subjects and unsubscribe footers to separate Bulk & auto sends from
 * regular 1-to-1 human emails.
 */
const AUTOMATED_OUTBOUND_SUBJECT_RE =
  /^(?:your receipt\b|your .+ gift voucher\b|you'?re booked in\b|thanks for getting in touch\b|confirming your\b|booking confirmation\b|appointment (?:confirmation|reminder)\b|reminder:\s|test email from\b|reset your password\b|welcome to\b|your .+ password\b)/i;

export function isAutomatedOutboundSubject(subject: string | null | undefined): boolean {
  const s = decodeEntities(subject ?? "").trim();
  if (!s) return false;
  return AUTOMATED_OUTBOUND_SUBJECT_RE.test(s);
}

/**
 * Which pile an email goes in. Single canonical classifier shared by the
 * server inbox list, unread count queries, and the client UI:
 *  - outbound sends or human replies from people -> "people";
 *  - incoming payment receipts, invoices, bills, payouts -> "receipts";
 *  - automated senders (noreply, notifications, failed payments) -> "notifications";
 *  - bulk mail carrying an unsubscribe link -> "promotions" (unless rescued
 *    as a human reply whose quoted footer echoed our own unsubscribe link).
 */
export function classifyEmail(input: {
  direction: "in" | "out";
  fromEmail: string;
  fromName: string | null;
  hasUnsubscribe: boolean;
  subject?: string | null;
  snippet?: string | null;
  isReply?: boolean;
}): InboxBucket {
  if (input.direction === "out") return "people";
  const local = input.fromEmail.split("@")[0] ?? "";
  const rawName = input.fromName ?? "";
  const domain = input.fromEmail.split("@")[1] ?? "";
  const isNotify =
    NOTIFY_LOCAL.test(local) ||
    NOTIFY_ANYWHERE.test(local) ||
    NOTIFY_DOMAINS.test(domain) ||
    /\bno[-_ ]?reply\b/i.test(rawName);
  const humanReply = Boolean(input.isReply || REPLY_SUBJECT_RE.test((input.subject ?? "").trim()));
  const isPromotion = !isNotify && input.hasUnsubscribe && !humanReply;

  // A real person replying on a thread (e.g. "Re: Your receipt - thanks!")
  // stays in "people"; otherwise incoming receipts/invoices go to "receipts".
  if (
    !(!isNotify && humanReply) &&
    isInboundReceiptEmail({
      fromEmail: input.fromEmail,
      subject: input.subject,
      snippet: input.snippet,
      isPromotion,
    })
  ) {
    return "receipts";
  }

  if (isNotify) return "notifications";
  if (isPromotion) return "promotions";
  return "people";
}

/**
 * The pile an email thread goes in, from its latest inbound message. The inbox
 * list (lib/inbox/unified) and the unread count share it.
 */
export function inboundEmailBucket(lastIn: {
  fromName: string | null;
  fromEmail: string | null;
  hasUnsubscribe: boolean | number;
  subject?: string | null;
  snippet?: string | null;
  isReply?: boolean;
}): InboxBucket {
  const party = displaySender(lastIn.fromName, lastIn.fromEmail);
  return classifyEmail({
    direction: "in",
    fromEmail: party.email,
    fromName: lastIn.fromName,
    hasUnsubscribe: !!lastIn.hasUnsubscribe,
    subject: lastIn.subject,
    snippet: lastIn.snippet,
    isReply: lastIn.isReply,
  });
}

/**
 * The inbox's Unread view: unread, and in the people pile. Automated mail,
 * promotions and spam chats are not counted. The Inbox nav badge and the
 * dashboard's "Unread messages" count by the same rule.
 */
export function inUnreadView(item: { unread: boolean; bucket: InboxBucket }): boolean {
  return item.unread && item.bucket === "people";
}

/** Readable text from an email's HTML, for the AI draft prompt. */
export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|h[1-6]|li|tr|blockquote)>/gi, "\n")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .trim();
}
