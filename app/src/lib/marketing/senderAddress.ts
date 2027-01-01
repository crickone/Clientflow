/**
 * Pure sender-address helpers for marketing email blasts. Zero DB or
 * server-only imports so both server pipelines (materialise, send, schedule)
 * and client forms (CampaignEditor) share the exact same domain rules.
 */

const SIMPLE_EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Lowercased domain part of an email address, or "" when malformed. */
export function emailDomainPart(email: string | null | undefined): string {
  const s = (email ?? "").trim().toLowerCase();
  const at = s.lastIndexOf("@");
  return at > 0 ? s.slice(at + 1) : "";
}

/** True when `fromEmail` is a valid address whose domain matches `sendingDomain`. */
export function isFromAddressOnDomain(
  fromEmail: string | null | undefined,
  sendingDomain: string | null | undefined,
): boolean {
  const email = (fromEmail ?? "").trim().toLowerCase();
  const domain = (sendingDomain ?? "").trim().toLowerCase();
  if (!email || !domain || !SIMPLE_EMAIL_RE.test(email)) return false;
  return emailDomainPart(email) === domain;
}

/**
 * Derive a valid From address on the tenant's bulk sending domain (e.g.
 * `info@optimalhealthatinspire.ie` + `mg.optimalhealthatinspire.ie` ->
 * `info@mg.optimalhealthatinspire.ie`). Preserves the local part when valid
 * and falls back to `info@<domain>`.
 */
export function marketingFromEmailForDomain(
  configuredEmail: string | null | undefined,
  sendingDomain: string | null | undefined,
): string {
  const email = (configuredEmail ?? "").trim().toLowerCase();
  const domain = (sendingDomain ?? "").trim().toLowerCase();
  if (!domain) return email;
  if (isFromAddressOnDomain(email, domain)) return email;

  const at = email.indexOf("@");
  const rawLocal = at > 0 ? email.slice(0, at) : "";
  const safeLocal = rawLocal.replace(/[^a-z0-9._+-]/g, "").replace(/^\.+|\.+$/g, "");
  const local = safeLocal || "info";
  return `${local}@${domain}`;
}

/**
 * Resolve the Reply-To address for a marketing send so replies to a
 * subdomain From address (e.g. `info@mg.clinic.ie`) still land in the
 * business's real inbox (`info@clinic.ie`). Returns null when there is no
 * valid address distinct from `fromEmail`.
 */
export function resolveMarketingReplyTo(
  sender: { replyTo?: string | null; fromEmail?: string | null },
  campaignFromEmail: string | null | undefined,
): string | null {
  const from = (campaignFromEmail ?? "").trim().toLowerCase();
  const candidates = [sender.replyTo, sender.fromEmail];
  for (const raw of candidates) {
    const email = (raw ?? "").trim().toLowerCase();
    if (email && SIMPLE_EMAIL_RE.test(email) && email !== from) {
      return email;
    }
  }
  return null;
}
