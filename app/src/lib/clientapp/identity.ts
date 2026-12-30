import "server-only";

import crypto from "node:crypto";
import { and, eq, inArray, isNull, lt } from "drizzle-orm";

import { hashPassword, verifyPassword } from "@/lib/auth";
import { getBusinessProfileForTenant } from "@/lib/businessProfile";
import { getClientAppLogoSrcForTenant } from "@/lib/branding";
import { clientAppBaseUrl } from "@/lib/clientAppHost";
import { authDb } from "@/lib/db/control";
import {
  clientCredentials,
  clientPasswordResets,
  clientSessions,
  clientSwitchHandoffs,
  clients,
} from "@/lib/db/schema";
import {
  getCurrentTenant,
  getTenantById,
  getTenantDbById,
  runWithTenant,
} from "@/lib/db/tenant";
import {
  hasEmailApiKey,
  isEmailConfiguredForTenant,
  renderEmailShell,
  sendEmailForTenant,
  sendPlatformEmail,
  textToParagraphs,
  type SendResult,
} from "@/lib/email";
import { isModuleOn } from "@/lib/features";
import { resolveClientAppCapabilities } from "./capabilities";
import { logActivity } from "@/lib/queries";
import { resetRateLimit } from "@/lib/rateLimit";
import { tokenKey } from "@/lib/security/tokenKey";
import {
  getFeatureFlagsForTenant,
  getSchedulingModeForTenant,
  getThemeForTenant,
  getVenueTypeForTenant,
  type VenueType,
} from "@/lib/settings";

/**
 * Deep Client Identity module — owns the full control-plane lifecycle for
 * client-app accounts:
 *   - Credentials (create, enable, disable, password reset, remove, orphan purge)
 *   - Session revocation (single helper shared across disable/reset/purge)
 *   - Login authentication (validates custom-domain tenant + live tenant client
 *     row BEFORE recording lastLoginAt)
 *   - Password reset & onboarding invite tokens (single-use, expiring, active +
 *     non-orphaned enforcement)
 *   - Staff invite/reset, bulk migration invite, and new-client auto-invite
 *     behind an injectable mail adapter seam
 */

export interface ClientSessionInfo {
  credentialId: number;
  tenantId: number;
  clientId: number;
}

export interface ClientLoginInfo {
  id: number;
  email: string;
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt: number | null;
}

export interface LinkedClientAccount {
  credentialId: number;
  tenantId: number;
  clientId: number;
  businessName: string;
  venueType: VenueType;
  logoSrc: string | null;
  isCurrent: boolean;
}

export type LoginResult = { ok: true } | { ok: false; error: string };

export type StaffPasswordResetResult =
  | {
      ok: true;
      email: string;
      reactivated: boolean;
      syncedTenantCount: number;
      hasUnlinkedOtherBusinesses: boolean;
    }
  | { ok: false; error: string };

export type StaffResetLinkResult =
  | { ok: true; url: string; email: string; reactivated: boolean }
  | { ok: false; error: string };

export type CreateCredentialResult =
  | { ok: true; credentialId: number; created: boolean; linkedExisting: boolean }
  | { ok: false; reason: "no-email" | "email-taken" };

export type AuthenticateClientResult =
  | { ok: true; session: ClientSessionInfo }
  | { ok: false; reason: "invalid" | "wrong_tenant" | "orphaned" };

export type ResetTokenView =
  | { status: "valid"; email: string; businessName: string; tenantId: number }
  | { status: "expired" | "used" | "invalid" };

export type ResetResult =
  | { ok: true; session: ClientSessionInfo }
  | { ok: false; error: string };

/** Injectable mail transport seam for client-identity emails (invites + resets). */
export interface ClientIdentityMailAdapter {
  isReady: (tenantId: number) => boolean;
  send: (
    tenantId: number,
    message: { to: string; subject: string; html: string; fromName: string; replyTo?: string },
  ) => Promise<SendResult>;
}

const RESET_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours — self-service forgot-password
const STAFF_RESET_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days — coach-sent password link
const INVITE_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days — first-password onboarding

const EMAIL_NOT_CONFIGURED_ERROR =
  "Email isn't set up yet. Connect Gmail or Resend in Settings > Email.";

/** Default production mail adapter: tenant mailbox first, platform Resend fallback. */
export const defaultClientIdentityMailAdapter: ClientIdentityMailAdapter = {
  isReady: (tenantId) => isEmailConfiguredForTenant(tenantId) || hasEmailApiKey(),
  send: async (tenantId, message) => {
    if (isEmailConfiguredForTenant(tenantId)) {
      const primary = await sendEmailForTenant(tenantId, {
        to: message.to,
        subject: message.subject,
        html: message.html,
      });
      if (primary.ok) return primary;
      console.warn(
        `[clientIdentity] tenant ${tenantId} email failed (${primary.error}); falling back to platform sender`,
      );
    }
    return sendPlatformEmail(message);
  },
};

// ── internal helpers (revocation + orphan cleanup) ────────────────────────────

type AuthExecutor = Pick<typeof authDb, "delete">;

/** Revoke every active client-app session for a credential. */
export function revokeClientSessions(credentialId: number, exec: AuthExecutor = authDb): void {
  exec.delete(clientSessions).where(eq(clientSessions.credentialId, credentialId)).run();
}

/** Delete a single credential along with all of its sessions and reset tokens. */
function purgeCredentialById(credentialId: number): void {
  revokeClientSessions(credentialId);
  authDb.delete(clientPasswordResets).where(eq(clientPasswordResets.credentialId, credentialId)).run();
  authDb.delete(clientCredentials).where(eq(clientCredentials.id, credentialId)).run();
}

/**
 * If a credential's tenant or tenant `clients` row no longer exists, purge the
 * stale control-plane credential (plus its sessions/tokens) and return true.
 */
function purgeIfOrphaned(cred: { id: number; tenantId: number; clientId: number }): boolean {
  const tenant = getTenantById(cred.tenantId);
  if (!tenant) {
    purgeCredentialById(cred.id);
    return true;
  }
  try {
    const tdb = getTenantDbById(cred.tenantId);
    const stillThere = tdb
      .select({ id: clients.id })
      .from(clients)
      .where(eq(clients.id, cred.clientId))
      .get();
    if (!stillThere) {
      purgeCredentialById(cred.id);
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

function newToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

// ── credential CRUD ───────────────────────────────────────────────────────────

export function getClientLogin(clientId: number, tenantId = getCurrentTenant().id): ClientLoginInfo | null {
  const c = authDb
    .select()
    .from(clientCredentials)
    .where(and(eq(clientCredentials.tenantId, tenantId), eq(clientCredentials.clientId, clientId)))
    .get();
  if (!c) return null;
  return {
    id: c.id,
    email: c.email,
    isActive: c.isActive,
    mustChangePassword: Boolean(c.mustChangePassword),
    lastLoginAt: c.lastLoginAt?.getTime() ?? null,
  };
}

export function enableClientLogin(
  clientId: number,
  email: string,
  password: string,
  options?: { tenantId?: number; allowedSyncTenantIds?: number[] },
): LoginResult & {
  email?: string;
  syncedTenantCount?: number;
  hasUnlinkedOtherBusinesses?: boolean;
} {
  const tenantId = options?.tenantId ?? getCurrentTenant().id;
  const normEmail = email.trim().toLowerCase();
  if (!normEmail.includes("@")) return { ok: false, error: "Enter a valid email." };
  if (password.length < 6) return { ok: false, error: "Password must be at least 6 characters." };

  // Uniqueness is per (email, tenant_id) so one person can belong to multiple
  // businesses (e.g. a local gym AND a GAA club), while two distinct people in
  // the same business still cannot collide on the same login email.
  let existingEmailInTenant = authDb
    .select()
    .from(clientCredentials)
    .where(and(eq(clientCredentials.email, normEmail), eq(clientCredentials.tenantId, tenantId)))
    .get();
  if (existingEmailInTenant && existingEmailInTenant.clientId !== clientId) {
    if (purgeIfOrphaned(existingEmailInTenant)) {
      existingEmailInTenant = undefined;
    } else {
      return { ok: false, error: "That email is already used by another login in this account." };
    }
  }

  const existingForClient = authDb
    .select()
    .from(clientCredentials)
    .where(and(eq(clientCredentials.tenantId, tenantId), eq(clientCredentials.clientId, clientId)))
    .get();

  const passwordHash = hashPassword(password);
  const target = existingEmailInTenant ?? existingForClient;

  const allowedSet = new Set(options?.allowedSyncTenantIds ?? []);
  const otherRows = authDb
    .select()
    .from(clientCredentials)
    .where(eq(clientCredentials.email, normEmail))
    .all()
    .filter((r) => r.tenantId !== tenantId && r.isActive && !purgeIfOrphaned(r));
  const siblingsToSync = otherRows.filter((r) => allowedSet.has(r.tenantId));
  const hasUnlinkedOtherBusinesses = otherRows.some((r) => !allowedSet.has(r.tenantId));

  authDb.transaction((tx) => {
    if (target) {
      tx.update(clientCredentials)
        .set({ email: normEmail, passwordHash, isActive: true, mustChangePassword: false, tenantId, clientId })
        .where(eq(clientCredentials.id, target.id))
        .run();
      revokeClientSessions(target.id, tx);
    } else {
      tx.insert(clientCredentials)
        .values({ email: normEmail, passwordHash, tenantId, clientId, isActive: true, mustChangePassword: false })
        .run();
    }
    for (const s of siblingsToSync) {
      tx.update(clientCredentials)
        .set({ passwordHash, mustChangePassword: false })
        .where(eq(clientCredentials.id, s.id))
        .run();
      revokeClientSessions(s.id, tx);
    }
  });

  resetRateLimit(`client-login:email:${normEmail}`);
  return {
    ok: true,
    email: normEmail,
    syncedTenantCount: 1 + siblingsToSync.length,
    hasUnlinkedOtherBusinesses,
  };
}

/**
 * Ensure a client has an app credential in the given tenant, for onboarding.
 * - If they already have one in this tenant, returns it with created:false.
 * - If this email already has an active, user-set password at ANOTHER business
 *   on Adonis, inherits that password hash (must_change_password=0) so the user
 *   can immediately switch between businesses in one tap without juggling a
 *   second password (`linkedExisting: true`).
 * - Otherwise mints an unknowable random temp password with
 *   must_change_password=1 — the member sets their password via the invite link.
 */
export function createClientCredential(
  tenantId: number,
  clientId: number,
  email: string,
): CreateCredentialResult {
  const normEmail = email.trim().toLowerCase();
  if (!normEmail.includes("@")) return { ok: false, reason: "no-email" };

  const existingForClient = authDb
    .select()
    .from(clientCredentials)
    .where(and(eq(clientCredentials.tenantId, tenantId), eq(clientCredentials.clientId, clientId)))
    .get();
  if (existingForClient) {
    return { ok: true, credentialId: existingForClient.id, created: false, linkedExisting: false };
  }

  const existingEmailInTenant = authDb
    .select()
    .from(clientCredentials)
    .where(and(eq(clientCredentials.email, normEmail), eq(clientCredentials.tenantId, tenantId)))
    .get();
  if (existingEmailInTenant && !purgeIfOrphaned(existingEmailInTenant)) {
    return { ok: false, reason: "email-taken" };
  }

  // Check if this person already has a verified active login at another business.
  const siblings = authDb
    .select()
    .from(clientCredentials)
    .where(eq(clientCredentials.email, normEmail))
    .all()
    .filter((s) => s.tenantId !== tenantId && s.isActive && !s.mustChangePassword)
    .sort((a, b) => (b.lastLoginAt?.getTime() ?? 0) - (a.lastLoginAt?.getTime() ?? 0) || b.id - a.id);

  let verifiedSibling: (typeof siblings)[number] | null = null;
  for (const s of siblings) {
    if (!purgeIfOrphaned(s)) {
      verifiedSibling = s;
      break;
    }
  }

  if (verifiedSibling) {
    const [row] = authDb
      .insert(clientCredentials)
      .values({
        email: normEmail,
        passwordHash: verifiedSibling.passwordHash,
        tenantId,
        clientId,
        isActive: true,
        mustChangePassword: false,
      })
      .returning({ id: clientCredentials.id })
      .all();
    return { ok: true, credentialId: row.id, created: true, linkedExisting: true };
  }

  const tempPassword = "cf-" + crypto.randomBytes(24).toString("hex");
  const [row] = authDb
    .insert(clientCredentials)
    .values({
      email: normEmail,
      passwordHash: hashPassword(tempPassword),
      tenantId,
      clientId,
      isActive: true,
      mustChangePassword: true,
    })
    .returning({ id: clientCredentials.id })
    .all();
  return { ok: true, credentialId: row.id, created: true, linkedExisting: false };
}

export function resetClientPassword(
  clientId: number,
  password: string,
  options?: { tenantId?: number; allowedSyncTenantIds?: number[] },
): StaffPasswordResetResult {
  const tenantId = options?.tenantId ?? getCurrentTenant().id;
  if (typeof password !== "string" || password.length < 6) {
    return { ok: false, error: "Password must be at least 6 characters." };
  }

  const target = authDb
    .select()
    .from(clientCredentials)
    .where(and(eq(clientCredentials.tenantId, tenantId), eq(clientCredentials.clientId, clientId)))
    .get();
  if (!target) {
    return { ok: false, error: "This member doesn't have an app login yet. Enable one first." };
  }
  if (purgeIfOrphaned(target)) {
    return { ok: false, error: "This member record could not be found." };
  }

  const nextHash = hashPassword(password);
  const reactivated = !target.isActive;

  // When the acting staff member also belongs to other businesses where this
  // member has an active login (e.g. a shared gym + clinic owner), keep the
  // password hash synced across those businesses so login + business switching
  // never break. Unrelated tenants are never touched.
  const allowedSet = new Set(options?.allowedSyncTenantIds ?? []);
  const otherRows = authDb
    .select()
    .from(clientCredentials)
    .where(eq(clientCredentials.email, target.email))
    .all()
    .filter((r) => r.id !== target.id && r.isActive && !purgeIfOrphaned(r));
  const siblingsToSync = otherRows.filter((r) => allowedSet.has(r.tenantId));
  const hasUnlinkedOtherBusinesses = otherRows.some((r) => !allowedSet.has(r.tenantId));

  authDb.transaction((tx) => {
    tx.update(clientCredentials)
      .set({ passwordHash: nextHash, mustChangePassword: false, isActive: true })
      .where(eq(clientCredentials.id, target.id))
      .run();
    revokeClientSessions(target.id, tx);
    for (const s of siblingsToSync) {
      tx.update(clientCredentials)
        .set({ passwordHash: nextHash, mustChangePassword: false })
        .where(eq(clientCredentials.id, s.id))
        .run();
      revokeClientSessions(s.id, tx);
    }
  });

  // Clear any failed-attempt lockout for this email so the newly set password
  // works immediately.
  resetRateLimit(`client-login:email:${target.email}`);

  return {
    ok: true,
    email: target.email,
    reactivated,
    syncedTenantCount: 1 + siblingsToSync.length,
    hasUnlinkedOtherBusinesses,
  };
}

/**
 * Update the login email on an existing client-app credential (e.g. after a
 * typo is corrected on the member's profile). Checks per-tenant uniqueness and
 * purges orphaned collisions cleanly.
 */
export function updateClientLoginEmail(
  clientId: number,
  newEmail: string,
  tenantId = getCurrentTenant().id,
): LoginResult & { email?: string } {
  const normEmail = (newEmail ?? "").trim().toLowerCase();
  if (!normEmail.includes("@")) return { ok: false, error: "Enter a valid email." };

  const target = authDb
    .select()
    .from(clientCredentials)
    .where(and(eq(clientCredentials.tenantId, tenantId), eq(clientCredentials.clientId, clientId)))
    .get();
  if (!target) return { ok: false, error: "This member doesn't have an app login yet." };
  if (target.email === normEmail) return { ok: true, email: normEmail };

  const clash = authDb
    .select()
    .from(clientCredentials)
    .where(and(eq(clientCredentials.email, normEmail), eq(clientCredentials.tenantId, tenantId)))
    .get();
  if (clash && clash.id !== target.id && !purgeIfOrphaned(clash)) {
    return { ok: false, error: "That email is already used by another login in this account." };
  }

  authDb
    .update(clientCredentials)
    .set({ email: normEmail })
    .where(eq(clientCredentials.id, target.id))
    .run();
  resetRateLimit(`client-login:email:${normEmail}`);
  return { ok: true, email: normEmail };
}

/**
 * Mint a single-use 7-day password setup/reset link for staff to hand directly
 * to a member (WhatsApp, SMS, or in person) without needing outbound email.
 * Provisions the credential if missing and reactivates disabled logins.
 */
export async function createStaffClientResetLink(input: {
  tenantId: number;
  clientId: number;
  overrideEmail?: string;
}): Promise<StaffResetLinkResult> {
  const { tenantId, clientId } = input;
  let login = getClientLogin(clientId, tenantId);
  let reactivated = false;

  if (!login) {
    const client = getTenantDbById(tenantId)
      .select({ email: clients.email })
      .from(clients)
      .where(eq(clients.id, clientId))
      .get();
    const targetEmail = (input.overrideEmail ?? client?.email ?? "").trim().toLowerCase();
    if (!targetEmail.includes("@")) {
      return { ok: false, error: "Add a valid email address for this member first." };
    }
    const cred = createClientCredential(tenantId, clientId, targetEmail);
    if (!cred.ok) {
      return {
        ok: false,
        error:
          cred.reason === "email-taken"
            ? "That email is already used by another login in this account."
            : "Enter a valid email.",
      };
    }
    login = getClientLogin(clientId, tenantId);
  } else if (!login.isActive) {
    setClientLoginActive(clientId, true, tenantId);
    reactivated = true;
    login = getClientLogin(clientId, tenantId);
  }

  if (!login) return { ok: false, error: "Could not create app login." };

  const token = createClientResetToken(login.id, STAFF_RESET_TTL_MS);
  const url = `${clientAppBaseUrl(tenantId)}/app/reset?token=${encodeURIComponent(token)}`;
  resetRateLimit(`client-login:email:${login.email}`);

  await runWithTenant(tenantId, () =>
    logActivity(
      "client.app_invite",
      reactivated
        ? `App login reactivated and direct setup link created for ${login!.email}`
        : `Direct app password link created for ${login!.email}`,
      { clientId },
    ),
  );

  return { ok: true, url, email: login.email, reactivated };
}

export function setClientLoginActive(clientId: number, active: boolean, tenantId = getCurrentTenant().id): void {
  authDb
    .update(clientCredentials)
    .set({ isActive: active })
    .where(and(eq(clientCredentials.tenantId, tenantId), eq(clientCredentials.clientId, clientId)))
    .run();
  if (!active) {
    const creds = authDb
      .select({ id: clientCredentials.id })
      .from(clientCredentials)
      .where(and(eq(clientCredentials.tenantId, tenantId), eq(clientCredentials.clientId, clientId)))
      .all();
    for (const c of creds) revokeClientSessions(c.id);
  }
}

export function removeClientLogin(clientId: number, tenantId = getCurrentTenant().id): void {
  const creds = authDb
    .select({ id: clientCredentials.id })
    .from(clientCredentials)
    .where(and(eq(clientCredentials.tenantId, tenantId), eq(clientCredentials.clientId, clientId)))
    .all();
  for (const c of creds) purgeCredentialById(c.id);
}

// ── authentication ────────────────────────────────────────────────────────────

/**
 * Verify email + password, enforce custom-domain tenant binding AND confirm the
 * tenant `clients` row still exists — ALL BEFORE recording `lastLoginAt`.
 * Supports one email across multiple businesses; on a custom domain only that
 * business's credential can authenticate. Purges orphaned credentials.
 */
export function authenticateClient(input: {
  email: string;
  password: string;
  hostTenantId?: number | null;
}): AuthenticateClientResult {
  const normEmail = (input.email ?? "").trim().toLowerCase();
  if (!normEmail || !input.password) return { ok: false, reason: "invalid" };

  const rows = authDb
    .select()
    .from(clientCredentials)
    .where(eq(clientCredentials.email, normEmail))
    .all()
    .sort(
      (a, b) =>
        (b.lastLoginAt?.getTime() ?? 0) - (a.lastLoginAt?.getTime() ?? 0) ||
        b.createdAt.getTime() - a.createdAt.getTime(),
    );
  if (rows.length === 0) return { ok: false, reason: "invalid" };

  if (input.hostTenantId != null) {
    const hostRow = rows.find((r) => r.tenantId === input.hostTenantId);
    if (!hostRow) {
      // Match existing invariant: if valid credentials exist on another tenant, report wrong_tenant without mutating lastLoginAt.
      const anyValidElsewhere = rows.some((r) => r.isActive && verifyPassword(input.password, r.passwordHash));
      return { ok: false, reason: anyValidElsewhere ? "wrong_tenant" : "invalid" };
    }
    if (!hostRow.isActive || !verifyPassword(input.password, hostRow.passwordHash)) {
      return { ok: false, reason: "invalid" };
    }
    if (purgeIfOrphaned(hostRow)) {
      return { ok: false, reason: "orphaned" };
    }
    authDb
      .update(clientCredentials)
      .set({ lastLoginAt: new Date() })
      .where(eq(clientCredentials.id, hostRow.id))
      .run();
    return {
      ok: true,
      session: { credentialId: hostRow.id, tenantId: hostRow.tenantId, clientId: hostRow.clientId },
    };
  }

  const matching = rows.filter((r) => r.isActive && verifyPassword(input.password, r.passwordHash));
  if (matching.length === 0) return { ok: false, reason: "invalid" };

  let sawOrphan = false;
  let chosen: (typeof matching)[number] | null = null;
  for (const cand of matching) {
    if (purgeIfOrphaned(cand)) {
      sawOrphan = true;
      continue;
    }
    const tenant = getTenantById(cand.tenantId);
    if (!tenant || !tenant.isActive) continue;
    if (!chosen) chosen = cand;
    // Prefer a business with client_app enabled if the first match has it off
    if (isModuleOn(getFeatureFlagsForTenant(cand.tenantId), "client_app")) {
      chosen = cand;
      break;
    }
  }

  if (!chosen) {
    return { ok: false, reason: sawOrphan ? "orphaned" : "invalid" };
  }

  authDb
    .update(clientCredentials)
    .set({ lastLoginAt: new Date() })
    .where(eq(clientCredentials.id, chosen.id))
    .run();

  return {
    ok: true,
    session: { credentialId: chosen.id, tenantId: chosen.tenantId, clientId: chosen.clientId },
  };
}

/**
 * List all live businesses linked to the signed-in member's account.
 * Security boundary: only siblings that share BOTH the same email AND the exact
 * same `passwordHash` are included — so a staff member at another business who
 * manually sets an arbitrary password can never bridge into another tenant's
 * account. Works on BOTH the shared app host and custom domains (switching off
 * a custom domain uses a 60s single-use handoff token).
 */
export function listLinkedClientAccounts(
  current: ClientSessionInfo,
  _hostTenantId?: number | null,
): LinkedClientAccount[] {
  const curr = authDb
    .select()
    .from(clientCredentials)
    .where(eq(clientCredentials.id, current.credentialId))
    .get();
  if (!curr || !curr.isActive) return [];

  const siblings = authDb
    .select()
    .from(clientCredentials)
    .where(eq(clientCredentials.email, curr.email))
    .all();

  const out: LinkedClientAccount[] = [];
  for (const row of siblings) {
    if (!row.isActive) continue;
    if (row.passwordHash !== curr.passwordHash) continue;
    if (purgeIfOrphaned(row)) continue;
    const tenant = getTenantById(row.tenantId);
    if (!tenant || !tenant.isActive) continue;
    if (!isModuleOn(getFeatureFlagsForTenant(row.tenantId), "client_app")) continue;

    const profile = getBusinessProfileForTenant(row.tenantId);
    out.push({
      credentialId: row.id,
      tenantId: row.tenantId,
      clientId: row.clientId,
      businessName: profile.businessName || tenant.name,
      venueType: getVenueTypeForTenant(row.tenantId),
      logoSrc: getClientAppLogoSrcForTenant(row.tenantId),
      isCurrent: row.id === curr.id,
    });
  }

  return out.sort((a, b) => a.businessName.localeCompare(b.businessName));
}

const HANDOFF_TTL_MS = 60 * 1000; // 60 seconds — single-use cross-domain business switch

/** Mint a 60-second single-use handoff token to switch to a linked business on another host. */
export function createClientSwitchHandoff(target: ClientSessionInfo): string {
  const raw = newToken();
  const now = Date.now();
  authDb.delete(clientSwitchHandoffs).where(lt(clientSwitchHandoffs.expiresAt, new Date(now))).run();
  authDb
    .insert(clientSwitchHandoffs)
    .values({
      token: tokenKey(raw),
      credentialId: target.credentialId,
      tenantId: target.tenantId,
      clientId: target.clientId,
      expiresAt: new Date(now + HANDOFF_TTL_MS),
    })
    .run();
  return raw;
}

/** Atomically consume a single-use switch handoff token and verify tenant/active/non-orphan state. */
export function consumeClientSwitchHandoff(
  rawToken: string,
  hostTenantId?: number | null,
): AuthenticateClientResult {
  const clean = (rawToken ?? "").trim();
  if (!clean) return { ok: false, reason: "invalid" };
  const hashed = tokenKey(clean);

  const row = authDb.transaction((tx) => {
    const found = tx
      .select()
      .from(clientSwitchHandoffs)
      .where(eq(clientSwitchHandoffs.token, hashed))
      .get();
    if (!found) return null;
    tx.delete(clientSwitchHandoffs).where(eq(clientSwitchHandoffs.token, hashed)).run();
    return found;
  });

  if (!row) return { ok: false, reason: "invalid" };
  if (row.expiresAt.getTime() < Date.now()) return { ok: false, reason: "invalid" };
  if (hostTenantId != null && row.tenantId !== hostTenantId) {
    return { ok: false, reason: "wrong_tenant" };
  }

  const cred = authDb
    .select()
    .from(clientCredentials)
    .where(eq(clientCredentials.id, row.credentialId))
    .get();
  if (!cred || !cred.isActive || cred.tenantId !== row.tenantId || cred.clientId !== row.clientId) {
    return { ok: false, reason: "invalid" };
  }
  if (purgeIfOrphaned(cred)) return { ok: false, reason: "orphaned" };

  authDb
    .update(clientCredentials)
    .set({ lastLoginAt: new Date() })
    .where(eq(clientCredentials.id, cred.id))
    .run();

  return {
    ok: true,
    session: { credentialId: cred.id, tenantId: cred.tenantId, clientId: cred.clientId },
  };
}

// ── password resets & onboarding tokens ───────────────────────────────────────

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

/** Resolve a token for the /app/reset page. Rejects disabled or orphaned credentials cleanly. */
export function verifyClientResetToken(token: string): ResetTokenView {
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
  if (!cred || !cred.isActive) return { status: "invalid" };
  if (purgeIfOrphaned(cred)) return { status: "invalid" };
  return {
    status: "valid",
    email: cred.email,
    businessName: getBusinessProfileForTenant(cred.tenantId).businessName,
    tenantId: cred.tenantId,
  };
}

/**
 * Complete a password reset or first-time setup from a single-use token.
 * Never reactivates a disabled login (burns the token and refuses); purges
 * orphaned credentials whose client row was deleted; revokes all prior sessions.
 */
export function completeClientPasswordReset(token: string, newPassword: string): ResetResult {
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

  const cred = authDb
    .select({
      id: clientCredentials.id,
      email: clientCredentials.email,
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
    return { ok: false, error: "This account is no longer active. Please contact your club or gym." };
  }
  if (purgeIfOrphaned(cred)) {
    return { ok: false, error: "This account is no longer active. Please contact your club or gym." };
  }

  // Because the member proved ownership of `cred.email` via the single-use
  // emailed token, sync the new password hash across all active credentials for
  // this email so their unified login + business switcher stay seamlessly paired.
  const nextHash = hashPassword(newPassword);
  const activeSiblings = authDb
    .select({ id: clientCredentials.id })
    .from(clientCredentials)
    .where(and(eq(clientCredentials.email, cred.email), eq(clientCredentials.isActive, true)))
    .all();

  authDb.transaction((tx) => {
    for (const s of activeSiblings) {
      tx.update(clientCredentials)
        .set(
          s.id === row.credentialId
            ? { passwordHash: nextHash, mustChangePassword: false, lastLoginAt: new Date() }
            : { passwordHash: nextHash, mustChangePassword: false },
        )
        .where(eq(clientCredentials.id, s.id))
        .run();
      revokeClientSessions(s.id, tx);
    }
    tx.update(clientPasswordResets)
      .set({ usedAt: new Date() })
      .where(eq(clientPasswordResets.id, row.id))
      .run();
  });

  resetRateLimit(`client-login:email:${cred.email}`);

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
 * Forgot-password entrypoint. ALWAYS returns `{ ok: true }` to avoid email
 * enumeration. Skips disabled or orphaned credentials. When `hostTenantId` is
 * given (a business's own domain), prefers that business's credential so the
 * email carries that business's branding and domain.
 */
export async function requestClientPasswordReset(
  email: string,
  mail: ClientIdentityMailAdapter = defaultClientIdentityMailAdapter,
  hostTenantId?: number | null,
): Promise<{ ok: true }> {
  const normEmail = (email ?? "").trim().toLowerCase();
  if (!normEmail.includes("@")) return { ok: true };
  const creds = authDb
    .select()
    .from(clientCredentials)
    .where(eq(clientCredentials.email, normEmail))
    .all()
    .filter((c) => c.isActive)
    .sort((a, b) => {
      if (hostTenantId != null) {
        const aMatch = a.tenantId === hostTenantId ? 1 : 0;
        const bMatch = b.tenantId === hostTenantId ? 1 : 0;
        if (aMatch !== bMatch) return bMatch - aMatch;
      }
      return (b.lastLoginAt?.getTime() ?? 0) - (a.lastLoginAt?.getTime() ?? 0) || b.id - a.id;
    });

  let cred: (typeof creds)[number] | null = null;
  for (const c of creds) {
    if (!purgeIfOrphaned(c)) {
      cred = c;
      break;
    }
  }
  if (!cred) return { ok: true };
  const token = createClientResetToken(cred.id, RESET_TTL_MS);
  void sendClientResetEmail(cred.tenantId, cred.email, token, "reset", mail).catch((err) => {
    console.error("[clientIdentity] reset email failed:", err);
  });
  return { ok: true };
}

export async function sendClientAppInvite(
  tenantId: number,
  credentialId: number,
  email: string,
  mail: ClientIdentityMailAdapter = defaultClientIdentityMailAdapter,
  linkedExisting = false,
): Promise<SendResult> {
  const mode = linkedExisting ? "linked" : "invite";
  const token = createClientResetToken(credentialId, linkedExisting ? STAFF_RESET_TTL_MS : INVITE_TTL_MS);
  return sendClientResetEmail(tenantId, email, token, mode, mail);
}

export async function sendClientPasswordLink(
  tenantId: number,
  credentialId: number,
  email: string,
  mode: "invite" | "staff_reset" | "linked" = "staff_reset",
  mail: ClientIdentityMailAdapter = defaultClientIdentityMailAdapter,
): Promise<SendResult> {
  const ttl = mode === "invite" ? INVITE_TTL_MS : STAFF_RESET_TTL_MS;
  const token = createClientResetToken(credentialId, ttl);
  return sendClientResetEmail(tenantId, email, token, mode, mail);
}

async function sendClientResetEmail(
  tenantId: number,
  email: string,
  token: string,
  mode: "reset" | "invite" | "staff_reset" | "linked",
  mail: ClientIdentityMailAdapter,
): Promise<SendResult> {
  const profile = getBusinessProfileForTenant(tenantId);
  const business = profile.businessName;
  const accent = getThemeForTenant(tenantId).accent;
  const baseUrl = clientAppBaseUrl(tenantId);
  const resetLink = `${baseUrl}/app/reset?token=${encodeURIComponent(token)}`;
  const appLink = `${baseUrl}/app`;

  const caps = resolveClientAppCapabilities({
    venueType: getVenueTypeForTenant(tenantId),
    schedulingMode: getSchedulingModeForTenant(tenantId),
    flags: getFeatureFlagsForTenant(tenantId),
  });
  const isClub = caps.isClub;
  const isClinic = caps.isClinicOnly;
  const isHybrid = caps.isHybrid;

  const heading =
    mode === "linked"
      ? `${business} is now in your app`
      : mode === "invite"
        ? `Welcome to the ${business} app`
        : mode === "staff_reset"
          ? `Set a new password`
          : `Reset your password`;

  const intro =
    mode === "linked"
      ? isClub
        ? `You've been added to the ${business} player app — where you'll see your squad fixtures, 1–15 team sheets, availability RSVPs, and training plans. Sign in with your existing app password, or open the app and switch to ${business} from the top menu.`
        : isClinic
          ? `You've been added to the ${business} app — where you can view your appointments, packages, and plans. Sign in with your existing app password, or open the app and switch to ${business} from the top menu.`
          : isHybrid
            ? `You've been added to the ${business} app — where you'll find your classes, recovery appointments, plans, and progress. Sign in with your existing app password, or open the app and switch to ${business} from the top menu.`
            : `You've been added to the ${business} app — where you'll find your plans, classes, and progress. Sign in with your existing app password, or open the app and switch to ${business} from the top menu.`
      : mode === "invite"
        ? isClub
          ? `Your ${business} player app account is ready — where you'll see squad fixtures, 1–15 team sheets, RSVP availability, and training plans. Create a password below to get straight in.`
          : isClinic
            ? `Your ${business} app account is ready — where you can view your appointments, packages, and plans. Create a password below to get straight in.`
            : isHybrid
              ? `Your ${business} app account is ready — where you'll find your classes, recovery appointments, plans, and progress. Create a password below to get straight in.`
              : `Your ${business} app account is ready — where you'll find your plans, book classes, and track your progress. Create a password below to get straight in.`
        : mode === "staff_reset"
          ? `${business} sent you a link to set a new password for your app account. Once you save it, you'll be signed straight in.`
          : `We received a request to reset the password for your ${business} app account.`;

  const cta =
    mode === "linked"
      ? `Open ${business} in the app`
      : mode === "invite"
        ? "Create your password"
        : mode === "staff_reset"
          ? "Set new password"
          : "Reset password";
  const primaryHref = mode === "linked" ? appLink : resetLink;

  const expiryNote =
    mode === "linked"
      ? `Forgot your existing password? <a href="${resetLink}" style="color:#6b7280;text-decoration:underline;">Reset it here</a> (link valid for 7 days).`
      : mode === "invite"
        ? "This link expires in 14 days."
        : mode === "staff_reset"
          ? "This link expires in 7 days. If you didn't expect this, you can safely ignore this email."
          : "This link expires in 2 hours. If you didn't request this, you can safely ignore this email.";
  const subject =
    mode === "linked"
      ? `${business} has been added to your app`
      : mode === "invite"
        ? `Set up your ${business} app login`
        : `Set a new ${business} app password`;

  const bodyHtml = `
    ${textToParagraphs(intro)}
    <p style="margin:0 0 24px;">
      <a href="${primaryHref}" style="display:inline-block;background:${accent};color:#0a0a0c;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:8px;font-size:14px;">${cta}</a>
    </p>
    <p style="margin:0;font-size:13px;color:#6b7280;">Or open this link in your browser:<br/><span style="color:#6b7280;word-break:break-all;">${primaryHref}</span></p>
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

  return mail.send(tenantId, {
    to: email,
    subject,
    html,
    fromName: business,
    replyTo: profile.email || undefined,
  });
}

// ── unified staff invite, bulk invite, and new-client auto-invite ─────────────

/**
 * Staff-initiated invite or password reset link for one member.
 * - Verifies email transport readiness first.
 * - Provisions a credential if missing; rolls it back if email delivery fails.
 * - Explicitly reactivates a previously disabled login (and records that in activity).
 */
export async function inviteOrSendResetLink(input: {
  tenantId: number;
  clientId: number;
  overrideEmail?: string;
  mail?: ClientIdentityMailAdapter;
}): Promise<LoginResult & { email?: string; reactivated?: boolean; linkedExisting?: boolean }> {
  const mail = input.mail ?? defaultClientIdentityMailAdapter;
  const { tenantId, clientId } = input;

  if (!mail.isReady(tenantId)) {
    return { ok: false, error: EMAIL_NOT_CONFIGURED_ERROR };
  }

  let login = getClientLogin(clientId, tenantId);
  let mode: "invite" | "staff_reset" | "linked" = "staff_reset";
  let newlyCreatedId: number | null = null;
  let reactivated = false;
  let linkedExisting = false;

  if (!login) {
    const client = getTenantDbById(tenantId)
      .select({ email: clients.email })
      .from(clients)
      .where(eq(clients.id, clientId))
      .get();
    const targetEmail = (input.overrideEmail ?? client?.email ?? "").trim().toLowerCase();
    if (!targetEmail.includes("@")) {
      return { ok: false, error: "Add a valid email address for this member first." };
    }
    const cred = createClientCredential(tenantId, clientId, targetEmail);
    if (!cred.ok) {
      return {
        ok: false,
        error: cred.reason === "email-taken" ? "That email is already used by another login in this account." : "Enter a valid email.",
      };
    }
    if (cred.created) newlyCreatedId = cred.credentialId;
    linkedExisting = cred.linkedExisting;
    login = getClientLogin(clientId, tenantId);
    mode = cred.linkedExisting ? "linked" : "invite";
  } else {
    if (!login.isActive) {
      setClientLoginActive(clientId, true, tenantId);
      reactivated = true;
    }
    if (login.mustChangePassword && !login.lastLoginAt) {
      mode = "invite";
    }
  }

  if (!login) return { ok: false, error: "Could not create app login." };

  const res = await sendClientPasswordLink(tenantId, login.id, login.email, mode, mail);
  if (!res.ok) {
    if (newlyCreatedId !== null) purgeCredentialById(newlyCreatedId);
    if (reactivated) setClientLoginActive(clientId, false, tenantId);
    return { ok: false, error: res.error };
  }

  const detail = reactivated
    ? `App login reactivated and password link emailed to ${login.email}`
    : mode === "linked"
      ? `Linked to existing app login (${login.email}) and welcome email sent`
      : mode === "invite"
        ? `App password setup email sent to ${login.email}`
        : `App password reset link emailed to ${login.email}`;

  await runWithTenant(tenantId, () => logActivity("client.app_invite", detail, { clientId }));
  return { ok: true, email: login.email, reactivated, linkedExisting };
}

/**
 * Migration bulk-invite: for the given clients (or ALL when `clientIds` is null)
 * that have an email and no existing credential, mint a credential and email an
 * onboarding link. Rolls back any freshly minted credential whose email fails to
 * send so members aren't left with unemailed accounts.
 */
export async function bulkInviteClients(input: {
  tenantId: number;
  clientIds: number[] | null;
  mail?: ClientIdentityMailAdapter;
}): Promise<{ ok: true; sent: number; skipped: number } | { ok: false; error: string }> {
  const mail = input.mail ?? defaultClientIdentityMailAdapter;
  const { tenantId } = input;

  if (!mail.isReady(tenantId)) {
    return { ok: false, error: EMAIL_NOT_CONFIGURED_ERROR };
  }

  const ids = Array.isArray(input.clientIds)
    ? input.clientIds.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0)
    : null;

  const tdb = getTenantDbById(tenantId);
  let rows: Array<{ id: number; email: string | null }>;
  if (ids === null) {
    rows = tdb.select({ id: clients.id, email: clients.email }).from(clients).all();
  } else if (ids.length === 0) {
    rows = [];
  } else {
    rows = tdb.select({ id: clients.id, email: clients.email }).from(clients).where(inArray(clients.id, ids)).all();
  }

  let sent = 0;
  let skipped = 0;
  for (const c of rows) {
    const email = (c.email ?? "").trim();
    if (!email.includes("@")) {
      skipped++;
      continue;
    }
    const cred = createClientCredential(tenantId, c.id, email);
    if (!cred.ok || !cred.created) {
      skipped++;
      continue;
    }
    const res = await sendClientAppInvite(tenantId, cred.credentialId, email, mail, cred.linkedExisting);
    if (res.ok) {
      sent++;
    } else {
      purgeCredentialById(cred.credentialId);
      skipped++;
    }
  }

  return { ok: true, sent, skipped };
}

/**
 * Best-effort auto-invite when staff creates a new client with an email and the
 * `client_app` module is enabled. Never mints a credential if email isn't ready
 * and rolls back on delivery failure.
 */
export async function maybeAutoInviteNewClient(input: {
  tenantId: number;
  clientId: number;
  email: string;
  mail?: ClientIdentityMailAdapter;
}): Promise<boolean> {
  const mail = input.mail ?? defaultClientIdentityMailAdapter;
  const cleanEmail = input.email.trim();
  if (!cleanEmail.includes("@")) return false;
  if (!isModuleOn(getFeatureFlagsForTenant(input.tenantId), "client_app")) return false;
  if (!mail.isReady(input.tenantId)) return false;

  try {
    const cred = createClientCredential(input.tenantId, input.clientId, cleanEmail);
    if (!cred.ok || !cred.created) return false;
    const sent = await sendClientAppInvite(input.tenantId, cred.credentialId, cleanEmail, mail, cred.linkedExisting);
    if (sent.ok) {
      await runWithTenant(input.tenantId, () =>
        logActivity(
          "client.app_invite",
          cred.linkedExisting
            ? `Linked to existing app login (${cleanEmail}) and welcome email sent`
            : `App password setup email sent to ${cleanEmail}`,
          { clientId: input.clientId },
        ),
      );
      return true;
    }
    purgeCredentialById(cred.credentialId);
    console.warn(`[clientIdentity] auto app invite failed for client #${input.clientId}: ${sent.error}`);
    return false;
  } catch (err) {
    console.warn(`[clientIdentity] auto app invite error for client #${input.clientId}:`, err);
    return false;
  }
}

/** Housekeeping: drop expired, unused reset tokens (safe to call from schedulers). */
export function purgeExpiredClientResets(): void {
  authDb
    .delete(clientPasswordResets)
    .where(and(lt(clientPasswordResets.expiresAt, new Date()), isNull(clientPasswordResets.usedAt)))
    .run();
}
