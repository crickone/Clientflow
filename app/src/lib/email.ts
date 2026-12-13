import "server-only";

import { Resend } from "resend";

import { readKey, readKeyForTenant, setKey } from "@/lib/settings";
import { getBusinessProfile, getBusinessProfileForTenant } from "@/lib/businessProfile";
import { getCurrentTenant } from "@/lib/db/tenant";
import { getGmailConnection, gmailSend, isGmailConnected } from "@/lib/gmail";
import { getImapConnection, isImapConnected, smtpSend } from "@/lib/imapEmail";
import { mailgunRouteDomain, sendThroughMailgun } from "@/lib/mailgunRoute";
import { currentEmailBrand } from "@/lib/emailBrand";
import { emailAttachmentsRefusal, type EmailAttachment } from "@/lib/email/attachments";

export type { EmailAttachment } from "@/lib/email/attachments";

/**
 * Email sending via Resend. Two moving parts:
 *  1. A GLOBAL API key (`RESEND_API_KEY`, one Resend account for the platform).
 *  2. A PER-TENANT sender identity (stored in the tenant's settings) — the
 *     from-name + from-address on the tenant's OWN verified domain, so Inspire
 *     mails come from inspirehealthandfitness.ie and Renova from its own domain.
 *     The address's domain must be verified in Resend before delivery works.
 */

export interface EmailSender {
  /** Display name recipients see, e.g. "Inspire Health & Fitness". */
  fromName: string;
  /** Sending address on a Resend-verified domain, e.g. hello@inspirehealthandfitness.ie. */
  fromEmail: string;
  /** Where replies go. Defaults to fromEmail when blank. */
  replyTo: string;
}

const SENDER_KEY = "email_sender";

/** The tenant's configured sender, with sensible defaults from its business profile. */
export function getEmailSender(): EmailSender {
  const profile = getBusinessProfile();
  const stored = readKey<Partial<EmailSender>>(SENDER_KEY, {});
  return {
    fromName: (stored.fromName ?? "").trim() || profile.businessName,
    fromEmail: (stored.fromEmail ?? "").trim().toLowerCase(),
    replyTo: (stored.replyTo ?? "").trim().toLowerCase(),
  };
}

/** Sender for an explicit tenant (background jobs). */
export function getEmailSenderForTenant(tenantId: number): EmailSender {
  const profile = getBusinessProfileForTenant(tenantId);
  const stored = readKeyForTenant<Partial<EmailSender>>(tenantId, SENDER_KEY, {});
  return {
    fromName: (stored.fromName ?? "").trim() || profile.businessName,
    fromEmail: (stored.fromEmail ?? "").trim().toLowerCase(),
    replyTo: (stored.replyTo ?? "").trim().toLowerCase(),
  };
}

export function setEmailSender(sender: EmailSender): void {
  setKey(SENDER_KEY, {
    fromName: sender.fromName.trim(),
    fromEmail: sender.fromEmail.trim().toLowerCase(),
    replyTo: sender.replyTo.trim().toLowerCase(),
  });
}

/** Is the platform key present? (Distinct from whether a tenant configured a sender.) */
export function hasEmailApiKey(): boolean {
  return Boolean(process.env.RESEND_API_KEY);
}

export type EmailProvider = "gmail" | "imap" | "resend" | "none";

/** Which provider the CURRENT tenant will actually send through. Gmail wins, then IMAP/SMTP, then Resend. */
export function getEmailProvider(): EmailProvider {
  let tenantId: number;
  try {
    tenantId = getCurrentTenant().id;
  } catch {
    // no tenant context
    return "none";
  }
  return getEmailProviderForTenant(tenantId);
}

/** Same as getEmailProvider for an EXPLICIT tenant (call inside runWithTenant; the sender reads the bound tenant DB). */
export function getEmailProviderForTenant(tenantId: number): EmailProvider {
  try {
    if (isGmailConnected(tenantId)) return "gmail";
  } catch {
    // fall through
  }
  try {
    if (isImapConnected(tenantId)) return "imap";
  } catch {
    // fall through
  }
  try {
    if (hasEmailApiKey() && getEmailSenderForTenant(tenantId).fromEmail) return "resend";
  } catch {
    // fall through
  }
  return "none";
}

/** Fully ready to send for the CURRENT tenant (Gmail, IMAP/SMTP, or Resend set up). */
export function isEmailConfigured(): boolean {
  return getEmailProvider() !== "none";
}

export function isEmailConfiguredForTenant(tenantId: number): boolean {
  return getEmailProviderForTenant(tenantId) !== "none";
}

export type SendResult =
  | { ok: true; id: string; threadId?: string }
  | { ok: false; error: string };

/**
 * Send one email using the current tenant's sender identity. Never throws —
 * returns a typed result so callers can surface a clean message.
 */
export type SendOpts = {
  to: string | string[];
  subject: string;
  html: string;
  text?: string;
  /** Overrides the tenant's default reply-to for this send. */
  replyTo?: string;
  /** Gmail threading, when replying inside an existing conversation. */
  gmailThread?: { threadId?: string; inReplyTo?: string; references?: string };
  /** Files to attach. Up to 5, 16 MB each, 18 MB in total; a bigger set is refused before anything is sent. */
  attachments?: EmailAttachment[];
};

/** Core send: Gmail if the tenant has it connected, else IMAP/SMTP if connected, else Resend. */
async function sendVia(tenantId: number | null, sender: EmailSender, opts: SendOpts): Promise<SendResult> {
  const refusal = emailAttachmentsRefusal(opts.attachments);
  if (refusal) return { ok: false, error: refusal };
  const attachments = opts.attachments?.length ? opts.attachments : undefined;

  if (tenantId !== null && isGmailConnected(tenantId)) {
    const conn = getGmailConnection(tenantId);
    if (conn) {
      const res = await gmailSend(tenantId, {
        fromName: sanitizeName(sender.fromName),
        fromEmail: conn.email,
        to: Array.isArray(opts.to) ? opts.to.join(", ") : opts.to,
        subject: opts.subject,
        html: opts.html,
        threadId: opts.gmailThread?.threadId,
        inReplyTo: opts.gmailThread?.inReplyTo,
        references: opts.gmailThread?.references,
        ...(attachments ? { attachments } : {}),
      });
      return res.ok
        ? { ok: true, id: res.id, threadId: res.threadId }
        : { ok: false, error: res.error };
    }
  }

  if (tenantId !== null && isImapConnected(tenantId)) {
    // The mailbox receives over IMAP but its SMTP server is out of reach from
    // our host: send through the business's verified Mailgun domain instead.
    const viaDomain = mailgunRouteDomain(tenantId);
    const mailbox = viaDomain ? getImapConnection(tenantId) : null;
    if (viaDomain && mailbox) {
      return sendThroughMailgun(tenantId, viaDomain, {
        fromName: sanitizeName(sender.fromName),
        mailboxEmail: mailbox.email,
        to: Array.isArray(opts.to) ? opts.to.join(", ") : opts.to,
        subject: opts.subject,
        html: opts.html,
        text: opts.text ?? htmlToText(opts.html),
        replyTo: opts.replyTo || sender.replyTo || undefined,
        inReplyTo: opts.gmailThread?.inReplyTo,
        references: opts.gmailThread?.references,
        ...(attachments ? { attachments } : {}),
      });
    }
    return smtpSend(tenantId, {
      fromName: sanitizeName(sender.fromName),
      to: Array.isArray(opts.to) ? opts.to.join(", ") : opts.to,
      subject: opts.subject, html: opts.html, text: opts.text,
      replyTo: opts.replyTo || sender.replyTo || undefined,
      inReplyTo: opts.gmailThread?.inReplyTo,
      references: opts.gmailThread?.references,
      ...(attachments ? { attachments } : {}),
    });
  }

  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    return { ok: false, error: "Email isn't set up yet — connect Gmail or add a Resend API key." };
  }
  if (!sender.fromEmail) {
    return { ok: false, error: "No sender address configured. Connect Gmail or set one in Settings → Email." };
  }
  const from = `${sanitizeName(sender.fromName)} <${sender.fromEmail}>`;
  const replyTo = opts.replyTo || sender.replyTo || sender.fromEmail;
  try {
    const resend = new Resend(apiKey);
    const { data, error } = await resend.emails.send({
      from,
      to: opts.to,
      subject: opts.subject,
      html: opts.html,
      text: opts.text ?? htmlToText(opts.html),
      replyTo,
      ...(attachments
        ? { attachments: attachments.map((a) => ({ filename: a.filename, content: a.content, contentType: a.mime })) }
        : {}),
    });
    if (error) return { ok: false, error: error.message || "Resend rejected the message." };
    return { ok: true, id: data?.id ?? "" };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Failed to send email." };
  }
}

/**
 * Send using the CURRENT (request-scoped) tenant's sender. Never throws.
 */
export async function sendEmail(opts: SendOpts): Promise<SendResult> {
  let tenantId: number | null = null;
  try {
    tenantId = getCurrentTenant().id;
  } catch {
    tenantId = null;
  }
  // Fail-closed tenant resolution: with no tenant there is no sender identity
  // to send as (getEmailSender() reads the tenant's settings and would throw).
  if (tenantId === null) {
    return { ok: false, error: "No tenant context — cannot resolve a sender." };
  }
  return sendVia(tenantId, getEmailSender(), opts);
}

/**
 * Send for an EXPLICIT tenant — used by background jobs (schedulers) that have
 * no request/cookie context.
 */
export async function sendEmailForTenant(tenantId: number, opts: SendOpts): Promise<SendResult> {
  return sendVia(tenantId, getEmailSenderForTenant(tenantId), opts);
}

/**
 * Send a PLATFORM email — one that's about the AdonisAgent account itself (staff
 * invites, team/account notices), NOT a business→customer email. Always sends
 * from AdonisAgent's OWN verified domain (adonisagent.ie) via Resend, so it
 * works for every tenant regardless of whether that tenant has connected its
 * own email provider. Business→customer mail must keep using sendEmail /
 * sendEmailForTenant (the tenant's own branded sender). Never throws.
 *
 * The default from-address (`no-reply@adonisagent.ie`) relies on adonisagent.ie
 * being verified in Resend (the same domain billing emails send from); override
 * with PLATFORM_EMAIL_FROM.
 */
export async function sendPlatformEmail(opts: {
  to: string | string[];
  subject: string;
  html: string;
  text?: string;
  /** Display name recipients see, e.g. "Optimal Health via AdonisAgent". */
  fromName?: string;
  /** Where replies go (e.g. the business's own email). Omitted when blank. */
  replyTo?: string;
  /** Files to attach (a receipt PDF); the same limits as sendEmail. */
  attachments?: EmailAttachment[];
}): Promise<SendResult> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    return { ok: false, error: "Platform email isn't configured (missing RESEND_API_KEY)." };
  }
  const refusal = emailAttachmentsRefusal(opts.attachments);
  if (refusal) return { ok: false, error: refusal };
  const fromEmail = process.env.PLATFORM_EMAIL_FROM || "no-reply@adonisagent.ie";
  const from = `${sanitizeName(opts.fromName || "AdonisAgent")} <${fromEmail}>`;
  try {
    const resend = new Resend(apiKey);
    const { data, error } = await resend.emails.send({
      from,
      to: opts.to,
      subject: opts.subject,
      html: opts.html,
      text: opts.text ?? htmlToText(opts.html),
      ...(opts.replyTo ? { replyTo: opts.replyTo } : {}),
      ...(opts.attachments?.length
        ? { attachments: opts.attachments.map((a) => ({ filename: a.filename, content: a.content, contentType: a.mime })) }
        : {}),
    });
    if (error) return { ok: false, error: error.message || "Resend rejected the message." };
    return { ok: true, id: data?.id ?? "" };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Failed to send email." };
  }
}

/** Strip characters that would break the `Name <addr>` from header. */
function sanitizeName(name: string): string {
  return name.replace(/["<>\r\n]/g, "").trim() || "AdonisAgent";
}

/** Very small HTML→text fallback for the plaintext part. */
function htmlToText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<br\s*\/?>(?=)/gi, "\n")
    .replace(/<\/(p|div|h[1-6]|li|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Wrap body content in a minimal, on-brand HTML shell. `accent` + `businessName`
 * come from the tenant so invite/notice/client emails all look consistent.
 */
export function renderEmailShell(opts: {
  businessName: string;
  accent?: string;
  heading?: string;
  bodyHtml: string;
  footer?: string;
  /**
   * An absolute URL to a logo image, shown in place of the business name.
   *
   * It has to be a raster image on a public URL: Gmail strips inline SVG and
   * ignores @font-face, so the mark and the Space Grotesk wordmark cannot
   * reach an inbox any other way. The file is rendered at 2x and displayed at
   * `logoWidth` so it stays sharp on a retina screen.
   */
  logoUrl?: string;
  /** Display width in CSS px. Defaults to 190, which suits the 380px-wide lockup. */
  logoWidth?: number;
}): string {
  // Every email a business sends wears its own brand: its uploaded logo, its
  // accent colour and its contact line (lib/emailBrand). An email that brings
  // its own logo (AdonisAgent's own billing emails) is left as it is.
  const brand = opts.logoUrl ? null : currentEmailBrand();
  const accent = brand?.accent || opts.accent || "#c9a24c";
  const brandLogo = brand?.logoUrl ?? null;
  const heading = opts.heading
    ? `<h1 style="margin:0 0 16px;font-size:20px;font-weight:700;color:#111827;">${escapeHtml(opts.heading)}</h1>`
    : "";
  const footer =
    (opts.footer !== undefined ? escapeHtml(opts.footer) : `You received this email from ${escapeHtml(opts.businessName)}.`) +
    (brand?.contactLine ? `<br/>${escapeHtml(brand.contactLine)}` : "");
  return `<!doctype html><html><body style="margin:0;background:#f3f4f6;padding:24px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">
    <tr><td style="height:4px;background:${accent};"></td></tr>
    <tr><td style="padding:32px 32px 28px;">
      ${
        opts.logoUrl
          ? `<img src="${opts.logoUrl}" width="${opts.logoWidth ?? 190}" alt="${escapeHtml(opts.businessName)}" style="display:block;border:0;outline:none;text-decoration:none;margin:0 0 22px;max-width:100%;height:auto;" />`
          : brandLogo
          ? `<img src="${escapeHtml(brandLogo)}" height="44" alt="${escapeHtml(opts.businessName)}" style="display:block;border:0;outline:none;text-decoration:none;margin:0 0 22px;height:44px;width:auto;max-width:240px;" />`
          : `<div style="font-size:13px;font-weight:700;letter-spacing:.02em;color:${accent};text-transform:uppercase;margin-bottom:20px;">${escapeHtml(opts.businessName)}</div>`
      }
      ${heading}
      <div style="font-size:15px;line-height:1.6;color:#374151;">${opts.bodyHtml}</div>
    </td></tr>
    <tr><td style="padding:0 32px 28px;">
      <div style="border-top:1px solid #e5e7eb;padding-top:16px;font-size:12px;color:#9ca3af;line-height:1.5;">${footer}</div>
    </td></tr>
  </table>
</body></html>`;
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Turn plain user-typed text into safe paragraph HTML (preserves line breaks). */
export function textToParagraphs(text: string): string {
  return text
    .split(/\n{2,}/)
    .map(
      (p) =>
        `<p style="margin:0 0 14px;">${escapeHtml(p).replace(/\n/g, "<br/>")}</p>`,
    )
    .join("");
}
