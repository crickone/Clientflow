import "server-only";

import { getBusinessProfileForTenant } from "@/lib/businessProfile";
import { getSiteChrome, headerLogoSrc } from "@/lib/cms/siteChrome";
import { getTenantDbById } from "@/lib/db/tenant";
import {
  escapeHtml,
  getEmailProviderForTenant,
  renderEmailShell,
  sendEmailForTenant,
  sendPlatformEmail,
  textToParagraphs,
  type EmailAttachment,
  type SendResult,
} from "@/lib/email";
import { formatEuro, formatLongDate, type Colourway, type DeliverTo, type GiftChannel } from "./model";

/**
 * The two voucher emails, branded per business: the buyer's receipt and the
 * recipient's gift. Sent from the business's own sender (Gmail, SMTP or its
 * Resend domain); a business with none, or whose sender fails, falls back to
 * the platform sender as "<Business> via AdonisAgent" with replies going to
 * the business. That fallback is a deliberate exception to "platform email
 * is for account notices", limited to these two emails, so a paid voucher is
 * never left undelivered.
 */

export interface VoucherMail {
  to: string;
  subject: string;
  html: string;
  /** The buyer's receipt PDF (lib/receipts), on the buyer's email only. */
  attachments?: EmailAttachment[];
}

export type VoucherMailer = (tenantId: number, mail: VoucherMail) => Promise<SendResult>;

export interface VoucherBrand {
  businessName: string;
  email: string;
  phone: string;
  website: string;
  /** An absolute raster logo URL, or null (Gmail drops SVG and data: images). */
  logoUrl: string | null;
}

/** The site header's logo as an absolute URL an inbox can load, or null. */
export function absoluteLogoUrl(src: string | null, siteUrl: string | null): string | null {
  if (!src || src.startsWith("data:") || /\.svg(\?|$)/i.test(src)) return null;
  if (/^https?:\/\//.test(src)) return src;
  if (!src.startsWith("/") || !siteUrl) return null;
  try {
    return `${new URL(siteUrl).origin}${src}`;
  } catch {
    return null;
  }
}

export function voucherBrand(tenantId: number, siteId: number | null, siteUrl: string | null): VoucherBrand {
  const p = getBusinessProfileForTenant(tenantId);
  let logoUrl: string | null = null;
  if (siteId) {
    try {
      logoUrl = absoluteLogoUrl(headerLogoSrc(getSiteChrome(getTenantDbById(tenantId), siteId).header), siteUrl);
    } catch {
      logoUrl = null;
    }
  }
  return { businessName: p.businessName, email: p.email, phone: p.phone, website: p.website, logoUrl };
}

const TRANSIENT_ERROR_RE = /timeout|timed out|429|rate limit|too many requests|5\d\d|econnreset|etimedout|enotfound|eai_again|socket|fetch failed|temporarily unavailable|service unavailable/i;

export function isTransientDeliveryError(error: string | undefined | null): boolean {
  return Boolean(error && TRANSIENT_ERROR_RE.test(error));
}

export async function sendVoucherEmail(tenantId: number, mail: VoucherMail): Promise<SendResult> {
  if (getEmailProviderForTenant(tenantId) !== "none") {
    const r = await sendEmailForTenant(tenantId, mail);
    if (r.ok) return r;
    console.error(`[vouchers] tenant ${tenantId} sender failed, trying the platform sender:`, r.error);
  }
  const p = getBusinessProfileForTenant(tenantId);
  const platformOpts = { ...mail, fromName: `${p.businessName} via AdonisAgent`, replyTo: p.email || undefined };
  const first = await sendPlatformEmail(platformOpts);
  if (first.ok || !isTransientDeliveryError(first.error)) return first;
  // One short automatic retry on transient provider/network blips (e.g. peak holiday morning traffic).
  console.warn(`[vouchers] tenant ${tenantId} platform fallback hit transient error (${first.error}); retrying once...`);
  await new Promise((resolve) => setTimeout(resolve, 2000));
  return sendPlatformEmail(platformOpts);
}

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

/** The card, as an email can draw it: no foil, the colourway's ground and ink. */
function cardHtml(c: Colourway, businessName: string, title: string, forName: string, code: string, expiry: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:380px;margin:0 auto;border-collapse:separate;border-radius:18px;background:${c.base};background-image:linear-gradient(135deg,${c.base} 0%,${c.base2} 100%);">
  <tr><td style="padding:24px 26px 0;font-family:${FONT};">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
      <td style="font-size:11px;letter-spacing:.24em;text-transform:uppercase;color:${c.ink};">${escapeHtml(businessName)}</td>
      <td align="right" style="font-size:10px;letter-spacing:.2em;text-transform:uppercase;color:${c.ink};opacity:.7;">Gift voucher</td>
    </tr></table>
  </td></tr>
  <tr><td align="center" style="padding:26px 26px 22px;font-family:${FONT};color:${c.ink};">
    <div style="font-size:40px;line-height:1.1;font-weight:600;">${escapeHtml(title)}</div>
    <div style="font-size:11px;letter-spacing:.2em;text-transform:uppercase;margin-top:10px;opacity:.8;">For ${escapeHtml(forName)}</div>
  </td></tr>
  <tr><td style="padding:0 26px 22px;font-family:${FONT};">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid ${c.foil[1]};"><tr>
      <td style="padding-top:12px;font-family:Menlo,Consolas,monospace;font-size:13px;letter-spacing:.14em;color:${c.ink};">${escapeHtml(code)}</td>
      <td align="right" style="padding-top:12px;font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:${c.ink};opacity:.7;">Valid until ${escapeHtml(formatLongDate(expiry))}</td>
    </tr></table>
  </td></tr>
</table>`;
}

function button(href: string, label: string, c: Colourway): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:22px auto 6px;"><tr>
  <td style="border-radius:999px;background:${c.base};"><a href="${escapeHtml(href)}" style="display:inline-block;padding:14px 30px;font-family:${FONT};font-size:14px;font-weight:600;color:${c.ink};text-decoration:none;">${escapeHtml(label)}</a></td>
</tr></table>`;
}

function contactLine(b: VoucherBrand): string {
  return [b.phone && `call ${b.phone}`, b.email && `email ${b.email}`].filter(Boolean).join(" or ");
}

export interface GiftEmailInput {
  brand: VoucherBrand;
  colourway: Colourway;
  fromName: string;
  toName: string;
  message: string | null;
  title: string;
  code: string;
  expiry: string;
  /** Public /v/<token> gift reveal URL, or null if the business has no website yet. */
  revealUrl: string | null;
  /**
   * True when it goes to the buyer instead, because there is no email for the
   * recipient and no WhatsApp to send it by: the same gift, with a line asking
   * them to pass it on.
   */
  passOn?: boolean;
}

/** To the recipient: "<From> sent you a gift", the card and optional reveal button. */
export function renderGiftEmail(i: GiftEmailInput): { subject: string; html: string } {
  const c = i.colourway;
  const contact = contactLine(i.brand);
  const logo = i.brand.logoUrl
    ? `<img src="${escapeHtml(i.brand.logoUrl)}" alt="${escapeHtml(i.brand.businessName)}" height="36" style="display:block;margin:0 auto;height:36px;width:auto;border:0;">`
    : `<div style="font-size:13px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#111827;">${escapeHtml(i.brand.businessName)}</div>`;
  const message = i.message
    ? `<p style="margin:0 auto 22px;max-width:420px;font-size:17px;line-height:1.6;font-style:italic;color:#374151;text-align:center;">&ldquo;${escapeHtml(i.message)}&rdquo;</p>`
    : "";
  const passOn = i.passOn
    ? `<tr><td style="padding:18px 24px 0;"><p style="margin:0;padding:12px 14px;border-radius:10px;background:#f3f4f6;font-size:14px;line-height:1.6;color:#374151;text-align:center;">We have no email address for ${escapeHtml(i.toName)}, so this comes to you. Please pass it on.</p></td></tr>`
    : "";
  const ctaHtml = i.revealUrl && i.revealUrl !== "#" ? button(i.revealUrl, "Open your gift", c) : "";
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(i.fromName)} sent you a gift</title></head>
<body style="margin:0;background:#f3f4f6;padding:24px 12px;font-family:${FONT};color:#111827;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:14px;border:1px solid #e5e7eb;">
  <tr><td align="center" style="padding:32px 24px 8px;">${logo}</td></tr>${passOn}
  <tr><td align="center" style="padding:18px 24px 6px;">
    <h1 style="margin:0;font-size:26px;line-height:1.25;font-weight:700;color:#111827;">${escapeHtml(i.fromName)} sent you a gift</h1>
  </td></tr>
  <tr><td style="padding:22px 24px 8px;">${cardHtml(c, i.brand.businessName, i.title, i.toName, i.code, i.expiry)}</td></tr>
  <tr><td style="padding:16px 24px 0;">${message}${ctaHtml}</td></tr>
  <tr><td align="center" style="padding:10px 24px 28px;font-size:13px;line-height:1.6;color:#6b7280;">
    ${contact ? `To book, ${escapeHtml(contact)}. Give them your code.` : "Give your code when you book."}
  </td></tr>
  <tr><td style="padding:0 24px 24px;"><div style="border-top:1px solid #e5e7eb;padding-top:14px;font-size:12px;color:#9ca3af;text-align:center;">Sent by ${escapeHtml(i.brand.businessName)}${i.brand.website ? ` &middot; ${escapeHtml(i.brand.website)}` : ""}</div></td></tr>
</table>
</body></html>`;
  const subject = i.passOn
    ? `Please pass this gift on to ${i.toName}`
    : `${i.fromName} sent you a gift from ${i.brand.businessName}`;
  return { subject, html };
}

export interface CustomerVoucherEmailInput {
  brand: VoucherBrand;
  colourway: Colourway;
  customerName: string;
  forName: string;
  message: string | null;
  title: string;
  code: string;
  expiry: string;
  revealUrl: string | null;
}

/**
 * Direct voucher copy emailed by staff (e.g. paid in cash or over the phone):
 * clean branded card, code, expiry, optional note & link to open/print.
 */
export function renderCustomerVoucherEmail(i: CustomerVoucherEmailInput): { subject: string; html: string } {
  const first = i.customerName.trim().split(/\s+/)[0] || "";
  const contact = contactLine(i.brand);
  const greeting = first ? `Hi ${first}, here is your ${i.brand.businessName} gift voucher.` : `Here is your ${i.brand.businessName} gift voucher.`;
  const noteHtml = i.message
    ? `<p style="margin:14px 0 0;font-size:15px;line-height:1.6;font-style:italic;color:#374151;text-align:center;">&ldquo;${escapeHtml(i.message)}&rdquo;</p>`
    : "";
  const ctaHtml = i.revealUrl && i.revealUrl !== "#" ? button(i.revealUrl, "Open your voucher", i.colourway) : "";
  const bodyHtml = `
    ${textToParagraphs(`${greeting} You can print it, forward this email, or quote the code when booking.`)}
    <div style="margin:18px 0;">${cardHtml(i.colourway, i.brand.businessName, i.title, i.forName, i.code, i.expiry)}</div>
    ${noteHtml}
    ${ctaHtml}
    ${textToParagraphs(`Code ${i.code}. Valid until ${formatLongDate(i.expiry)}.${contact ? ` To book, ${contact}.` : ""}`)}`;
  const html = renderEmailShell({
    businessName: i.brand.businessName,
    accent: i.colourway.base,
    heading: "Your gift voucher",
    bodyHtml,
    footer: `Sent by ${i.brand.businessName}.`,
    logoUrl: i.brand.logoUrl ? escapeHtml(i.brand.logoUrl) : undefined,
    logoWidth: 160,
  });
  return { subject: `Your ${i.brand.businessName} gift voucher`, html };
}

export interface ReceiptEmailInput {
  brand: VoucherBrand;
  colourway: Colourway;
  buyerName: string;
  toName: string;
  title: string;
  paidEur: number;
  code: string;
  expiry: string;
  revealUrl: string;
  deliverTo: DeliverTo;
  recipientEmail: string | null;
  /** For display ("087 123 4567"), or null. */
  recipientPhone?: string | null;
  /** How the gift will reach them (deliver.ts giftChannel); null when it goes to the buyer. Omitted: by email. */
  channel?: GiftChannel | null;
  deliverOn: string | null;
}

/** To the buyer: what they paid, the card, the voucher link, and what happens next. */
export function renderReceiptEmail(i: ReceiptEmailInput): { subject: string; html: string } {
  const first = i.buyerName.split(/\s+/)[0] || "";
  const channel = i.channel ?? (i.recipientEmail ? "email" : "buyer");
  const on = i.deliverOn ? ` on ${formatLongDate(i.deliverOn)} at 9am` : "";
  const next =
    i.deliverTo === "buyer"
      ? "Here is your voucher. Print it or forward this email."
      : channel === "email"
        ? i.deliverOn
          ? `We will email it to ${i.toName} at ${i.recipientEmail}${on}.`
          : `We have emailed it to ${i.toName} at ${i.recipientEmail}.`
        : channel === "whatsapp"
          ? i.deliverOn
            ? `We will send it to ${i.toName} by WhatsApp at ${i.recipientPhone}${on}.`
            : `We have sent it to ${i.toName} by WhatsApp at ${i.recipientPhone}.`
          : i.deliverOn
            ? `We will email it to you${on} to pass on to ${i.toName}.`
            : `We have no email for ${i.toName}. Please pass this voucher on to them.`;
  const contact = contactLine(i.brand);
  const bodyHtml = `
    ${textToParagraphs(`${first ? `Thanks, ${first}.` : "Thanks."} You paid ${formatEuro(i.paidEur)} for a gift voucher for ${i.toName}.`)}
    ${textToParagraphs(next)}
    <div style="margin:18px 0;">${cardHtml(i.colourway, i.brand.businessName, i.title, i.toName, i.code, i.expiry)}</div>
    ${button(i.revealUrl, "Open the voucher", i.colourway)}
    ${textToParagraphs(`Code ${i.code}. Valid until ${formatLongDate(i.expiry)}.${contact ? ` To book, ${contact}.` : ""}`)}`;
  const html = renderEmailShell({
    businessName: i.brand.businessName,
    accent: i.colourway.base,
    heading: "Your gift voucher",
    bodyHtml,
    footer: `Sent by ${i.brand.businessName}.`,
    logoUrl: i.brand.logoUrl ? escapeHtml(i.brand.logoUrl) : undefined,
    logoWidth: 160,
  });
  return { subject: `Your ${i.brand.businessName} gift voucher`, html };
}
