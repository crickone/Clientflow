import "server-only";

import crypto from "node:crypto";
import { and, eq, isNull, lt } from "drizzle-orm";

import { authDb } from "@/lib/db/control";
import { runWithTenant } from "@/lib/db/tenant";
import { clientCredentials, clientPasswordResets, clientSessions } from "@/lib/db/schema";
import { hashPassword } from "@/lib/auth";
import type { ClientSessionInfo } from "@/lib/clientAuth";
import { clientAppBaseUrl } from "@/lib/clientAppHost";
import {
  isEmailConfiguredForTenant,
  renderEmailShell,
  sendEmailForTenant,
  sendPlatformEmail,
  textToParagraphs,
  type SendResult,
} from "@/lib/email";
import { getBusinessProfileForTenant } from "@/lib/businessProfile";
import { getThemeForTenant } from "@/lib/settings";
import { tokenKey } from "@/lib/security/tokenKey";

/**
 * Client-app password resets + first-password invites. A single-use, expiring
 * token bound to a client_credentials row (control plane). Used by:
 *  - the migration bulk-invite ("set your password" onboarding link), and
 *  - the client-app forgot-password flow.
 * The tenant is ALWAYS resolved from the credential row — never from a request
 * cookie — so the forgot-password flow (unauthenticated, no tenant context)
 * still emails from the correct business.
 */

const RESET_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours — self-service forgot-password
const STAFF_RESET_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days — coach-sent password link
const INVITE_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days — first-password onboarding

function newToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

/**
 * Mint a fresh single-use token for a credential, superseding any prior unused
 * token for it (so a re-send invalidates old links). Returns the raw token.
 */
export function createClientResetToken(credentialId: number, ttlMs = RESET_TTL_MS): string {
  authDb
    .delete(clientPasswordResets)
    .where(
      and(
        eq(clientPasswordResets.credentialId, credentialId),
        isNull(clientPasswordResets.usedAt),
      ),
    )
    .run();
  const token = newToken();
  authDb
    .insert(clientPasswordResets)
    .values({ credentialId, token: tokenKey(token), expiresAt: new Date(Date.now() + ttlMs) })
    .run();
  return token;
}

export type ResetTokenView =
  | { status: "valid"; email: string; businessName: string; tenantId: number }
  | { status: "expired" | "used" | "invalid" };

/** Resolve a token for the /app/reset page. Never throws. */
export function verifyResetToken(token: string): ResetTokenView {
  const row = authDb
    .select()
    .from(clientPasswordResets)
    .where(eq(clientPasswordResets.token, tokenKey(token)))
    .get();
  if (!row) return { status: "invalid" };
  if (row.usedAt) return { status: "used" };
  if (row.expiresAt.getTime() < Date.now()) return { status: "expired" };
  const cred = authDb
    .select()
    .from(clientCredentials)
    .where(eq(clientCredentials.id, row.credentialId))
    .get();
  if (!cred) return { status: "invalid" };
  return {
    status: "valid",
    email: cred.email,
    businessName: getBusinessProfileForTenant(cred.tenantId).businessName,
    tenantId: cred.tenantId,
  };
}

export type ResetResult = { ok: true; session: ClientSessionInfo } | { ok: false; error: string };

/**
 * Set a new password from a token: single-use + expiry enforced. Clears
 * must_change_password and returns the verified ClientSessionInfo so the caller
 * can sign the member straight into the app without a second login screen.
 */
export function completeClientReset(token: string, newPassword: string): ResetResult {
  if (typeof newPassword !== "string" || newPassword.length < 6) {
    return { ok: false, error: "Password must be at least 6 characters." };
  }
  const row = authDb
    .select()
    .from(clientPasswordResets)
    .where(eq(clientPasswordResets.token, tokenKey(token)))
    .get();
  if (!row) return { ok: false, error: "This link is invalid." };
  if (row.usedAt) return { ok: false, error: "This link has already been used." };
  if (row.expiresAt.getTime() < Date.now()) {
    return { ok: false, error: "This link has expired. Request a new one." };
  }

  // A reset link must NOT silently re-enable a login an admin has disabled
  // (member left / fraud / GDPR). If the credential is no longer active, burn
  // the token and refuse — admin revocation stays durable against a pending
  // link, and we never flip isActive back on.
  const cred = authDb
    .select({
      id: clientCredentials.id,
      tenantId: clientCredentials.tenantId,
      clientId: clientCredentials.clientId,
      isActive: clientCredentials.isActive,
    })
    .from(clientCredentials)
    .where(eq(clientCredentials.id, row.credentialId))
    .get();
  if (!cred || !cred.isActive) {
    authDb
      .update(clientPasswordResets)
      .set({ usedAt: new Date() })
      .where(eq(clientPasswordResets.id, row.id))
      .run();
    return { ok: false, error: "This account is no longer active. Please contact your gym." };
  }

  authDb.transaction((tx) => {
    tx
      // Only the password + first-login flag change — never isActive (the
      // credential is already active; a reset must not reactivate a disabled one).
      .update(clientCredentials)
      .set({ passwordHash: hashPassword(newPassword), mustChangePassword: false, lastLoginAt: new Date() })
      .where(eq(clientCredentials.id, row.credentialId))
      .run();
    tx
      .update(clientPasswordResets)
      .set({ usedAt: new Date() })
      .where(eq(clientPasswordResets.id, row.id))
      .run();
    // Revoke every existing app session for this credential. This flow is
    // token-bearer-authenticated, not cookie-authenticated, so there's no
    // "current session" to preserve — a password reset/first-set should log
    // out any other device using the old (or, for an invite, a not-yet-known)
    // password.
    tx
      .delete(clientSessions)
      .where(eq(clientSessions.credentialId, row.credentialId))
      .run();
  });
  return {
    ok: true,
    session: {
      credentialId: cred.id,
      tenantId: cred.tenantId,
      clientId: cred.clientId,
    },
  };
}

/**
 * Forgot-password entrypoint. ALWAYS returns success-shaped to avoid email
 * enumeration — the caller can't tell whether an account existed. When an active
 * credential is found, a reset link is emailed from that credential's tenant.
 */
export async function requestClientReset(email: string): Promise<{ ok: true }> {
  const normEmail = (email ?? "").trim().toLowerCase();
  if (!normEmail.includes("@")) return { ok: true };
  const cred = authDb
    .select()
    .from(clientCredentials)
    .where(eq(clientCredentials.email, normEmail))
    .get();
  if (!cred || !cred.isActive) return { ok: true };
  const token = createClientResetToken(cred.id, RESET_TTL_MS);
  // Fire-and-forget the email so the response returns at the same speed whether
  // or not the account exists — awaiting the outbound mail API here would leak
  // (via latency) whether an address belongs to a client of this clinic.
  void sendClientResetEmail(cred.tenantId, cred.email, token, "reset").catch((err) => {
    console.error("[clientPasswordReset] reset email failed:", err);
  });
  return { ok: true };
}

/**
 * Bulk-invite & new-member onboarding entrypoint: mint a 14-day token for an
 * existing credential and email the "create your password" link.
 */
export async function sendClientAppInvite(
  tenantId: number,
  credentialId: number,
  email: string,
): Promise<SendResult> {
  const token = createClientResetToken(credentialId, INVITE_TTL_MS);
  return sendClientResetEmail(tenantId, email, token, "invite");
}

/**
 * Coach-initiated password link (from a member's profile): mints a 7-day
 * single-use link so the member chooses their own password and signs straight
 * in, without overwriting their current password before they open the email.
 */
export async function sendClientPasswordLink(
  tenantId: number,
  credentialId: number,
  email: string,
  mode: "invite" | "staff_reset" = "staff_reset",
): Promise<SendResult> {
  const ttl = mode === "invite" ? INVITE_TTL_MS : STAFF_RESET_TTL_MS;
  const token = createClientResetToken(credentialId, ttl);
  return sendClientResetEmail(tenantId, email, token, mode);
}

async function sendClientResetEmail(
  tenantId: number,
  email: string,
  token: string,
  mode: "reset" | "invite" | "staff_reset",
): Promise<SendResult> {
  const profile = getBusinessProfileForTenant(tenantId);
  const business = profile.businessName;
  const accent = getThemeForTenant(tenantId).accent;
  // The business's own domain once it's live, so members get used to one address.
  const link = `${clientAppBaseUrl(tenantId)}/app/reset?token=${encodeURIComponent(token)}`;

  const heading =
    mode === "invite"
      ? `Welcome to the ${business} app`
      : mode === "staff_reset"
        ? `Set a new password`
        : `Reset your password`;
  const intro =
    mode === "invite"
      ? `Your ${business} app account is ready — where you'll find your plans, book classes, and track your progress. Create a password below to get straight in.`
      : mode === "staff_reset"
        ? `${business} sent you a link to set a new password for your app account. Once you save it, you'll be signed straight in.`
        : `We received a request to reset the password for your ${business} app account.`;
  const cta =
    mode === "invite"
      ? "Create your password"
      : mode === "staff_reset"
        ? "Set new password"
        : "Reset password";
  const expiryNote =
    mode === "invite"
      ? "This link expires in 14 days."
      : mode === "staff_reset"
        ? "This link expires in 7 days. If you didn't expect this, you can safely ignore this email."
        : "This link expires in 2 hours. If you didn't request this, you can safely ignore this email.";
  const subject =
    mode === "invite"
      ? `Set up your ${business} app login`
      : `Set a new ${business} app password`;

  const bodyHtml = `
    ${textToParagraphs(intro)}
    <p style="margin:0 0 24px;">
      <a href="${link}" style="display:inline-block;background:${accent};color:#0a0a0c;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:8px;font-size:14px;">${cta}</a>
    </p>
    <p style="margin:0;font-size:13px;color:#6b7280;">Or paste this link into your browser:<br/><span style="color:#6b7280;word-break:break-all;">${link}</span></p>
    <p style="margin:16px 0 0;font-size:13px;color:#6b7280;">${expiryNote}</p>`;
  const html = runWithTenant(tenantId, () =>
    renderEmailShell({
      businessName: business,
      accent,
      heading,
      bodyHtml,
      footer: `Sent by ${business}.`,
    }),
  );

  // Try the business's own connected mailbox first; if none is configured or
  // delivery fails (e.g. expired Gmail OAuth or unreachable SMTP), fall back to
  // AdonisAgent's verified platform sender so password links never silently fail.
  if (isEmailConfiguredForTenant(tenantId)) {
    const primary = await sendEmailForTenant(tenantId, { to: email, subject, html });
    if (primary.ok) return primary;
    console.warn(`[clientPasswordReset] tenant ${tenantId} email failed (${primary.error}); falling back to platform sender`);
  }
  return sendPlatformEmail({
    to: email,
    subject,
    html,
    fromName: business,
    replyTo: profile.email || undefined,
  });
}

/** Housekeeping: drop expired, unused tokens (safe to call from schedulers). */
export function purgeExpiredClientResets(): void {
  authDb
    .delete(clientPasswordResets)
    .where(and(lt(clientPasswordResets.expiresAt, new Date()), isNull(clientPasswordResets.usedAt)))
    .run();
}
