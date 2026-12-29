"use server";

import crypto from "node:crypto";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { and, eq, ne } from "drizzle-orm";
import { z } from "zod";

import { getAppBaseUrl } from "@/lib/appUrl";
import { authDb } from "@/lib/db/control";
import { authSessions, memberships, users } from "@/lib/db/schema";
import { getCurrentMembership, hashPassword, requireAdmin, SESSION_COOKIE } from "@/lib/auth";
import { createInvite, inviteAcceptUrl, sendInviteEmail } from "@/lib/invites";
import { resetRateLimit } from "@/lib/rateLimit";
import { tokenKey } from "@/lib/security/tokenKey";
import { createUserResetToken, sendUserResetEmail } from "@/lib/userPasswordReset";
import { sharedIdentityError } from "@/lib/users/accessPolicy";
import { applyMemberEmailUpdate } from "@/lib/users/emailUpdate";

export type Role = "admin" | "staff";
export type ActionResult = { ok: true } | { ok: false; error: string };
export type CreateResult =
  | {
      ok: true;
      note?: string;
      /** false when the invite couldn't be emailed (no provider / send failed). */
      emailSent?: boolean;
      /** The accept-invite link, so the admin can share it manually if needed. */
      inviteLink?: string;
    }
  | { ok: false; error: string };

/**
 * The acting admin's identity + active clinic. requireAdmin already throws unless
 * the caller is an admin in the active tenant, so getCurrentMembership is non-null
 * here. Every action below is scoped to THIS tenant — an admin manages only the
 * roster of the clinic they're currently in.
 */
async function adminContext(): Promise<{
  meId: number;
  meName: string | null;
  meIsPlatformAdmin: boolean;
  tenantId: number;
}> {
  const me = await requireAdmin();
  const current = getCurrentMembership();
  if (!current) throw new Error("UNAUTHENTICATED");
  return {
    meId: me.id,
    meName: me.name,
    meIsPlatformAdmin: Boolean(me.isPlatformAdmin),
    tenantId: current.tenant.id,
  };
}

/** Count active admin memberships in a tenant other than `exceptUserId`. */
function otherActiveAdmins(tenantId: number, exceptUserId: number): number {
  return authDb
    .select({ id: memberships.id })
    .from(memberships)
    .where(
      and(
        eq(memberships.tenantId, tenantId),
        eq(memberships.role, "admin"),
        eq(memberships.isActive, true),
        ne(memberships.userId, exceptUserId),
      ),
    )
    .all().length;
}

/**
 * Does an identity with this email already exist, and is it already a member of
 * the active clinic? Powers the Add-user dialog: it reveals name/password fields
 * only for a brand-new email, and warns when the person is already in the clinic.
 */
export async function lookupIdentityAction(
  email: string,
): Promise<
  | { ok: true; exists: boolean; name: string | null; alreadyMember: boolean }
  | { ok: false; error: string }
> {
  const { tenantId } = await adminContext();
  const parsed = z.string().email().safeParse(email);
  if (!parsed.success) return { ok: false, error: "Invalid email" };
  const e = parsed.data.trim().toLowerCase();

  const identity = authDb
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(eq(users.email, e))
    .get();
  if (!identity) return { ok: true, exists: false, name: null, alreadyMember: false };

  const mem = authDb
    .select({ id: memberships.id })
    .from(memberships)
    .where(
      and(eq(memberships.userId, identity.id), eq(memberships.tenantId, tenantId)),
    )
    .get();
  return { ok: true, exists: true, name: identity.name, alreadyMember: !!mem };
}

const createSchema = z.object({
  email: z.string().email(),
  role: z.enum(["admin", "staff"]),
  name: z.string().max(120).optional(),
  password: z.string().optional(),
  // "invite" (default) emails a set-password link; "password" sets one manually.
  mode: z.enum(["invite", "password"]).optional(),
});

/**
 * Add someone to the active clinic. If the email already exists as an identity,
 * grant a membership (no password — they already have one). Otherwise create the
 * identity (name + temp password, must-change) AND the membership.
 */
export async function createUserAction(input: {
  email: string;
  role: Role;
  name?: string;
  password?: string;
  mode?: "invite" | "password";
}): Promise<CreateResult> {
  const { meId, meName, tenantId } = await adminContext();
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid" };
  }
  const email = parsed.data.email.trim().toLowerCase();
  const mode = parsed.data.mode ?? "invite";
  const role = parsed.data.role;

  const existing = authDb
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, email))
    .get();

  if (existing) {
    const already = authDb
      .select({ id: memberships.id })
      .from(memberships)
      .where(and(eq(memberships.userId, existing.id), eq(memberships.tenantId, tenantId)))
      .get();
    if (already) return { ok: false, error: "Already in this clinic" };
    authDb
      .insert(memberships)
      .values({ userId: existing.id, tenantId, role, isActive: true })
      .run();
    revalidatePath("/settings/users");
    // They already have a login — nothing to email; they can sign in as usual.
    return { ok: true, note: "Existing user added — they use their current login." };
  }

  const name = parsed.data.name?.trim() || null;

  // Manual-password path: admin sets a temporary password to hand over.
  if (mode === "password") {
    if (!name) return { ok: false, error: "Name is required for a new user" };
    const password = parsed.data.password;
    if (!password || password.length < 8) {
      return { ok: false, error: "Password must be at least 8 characters" };
    }
    authDb.transaction((tx) => {
      const created = tx
        .insert(users)
        .values({
          email,
          name,
          passwordHash: hashPassword(password),
          role,
          mustChangePassword: true,
          isActive: true,
        })
        .returning({ id: users.id })
        .get();
      tx
        .insert(memberships)
        .values({ userId: created.id, tenantId, role, isActive: true })
        .run();
    });
    revalidatePath("/settings/users");
    return { ok: true };
  }

  // Invite path: create the identity with an unusable random password, then email
  // a set-password link. must_change_password stays true until they accept.
  const created = authDb.transaction((tx) => {
    const u = tx
      .insert(users)
      .values({
        email,
        name,
        passwordHash: hashPassword(crypto.randomBytes(24).toString("hex")),
        role,
        mustChangePassword: true,
        isActive: true,
      })
      .returning({ id: users.id })
      .get();
    tx
      .insert(memberships)
      .values({ userId: u.id, tenantId, role, isActive: true })
      .run();
    return u;
  });

  const token = createInvite({ email, tenantId, userId: created.id, role, invitedByUserId: meId });
  const sent = await sendInviteEmail({ email, token, role, inviterName: meName });
  const inviteLink = inviteAcceptUrl(token);
  revalidatePath("/settings/users");
  if (!sent.ok) {
    return {
      ok: true,
      emailSent: false,
      inviteLink,
      note: `Account created, but the invite email couldn't be sent (${sent.error}). Share the link below, or set up email in Settings → Email and use "Resend invite".`,
    };
  }
  return { ok: true, emailSent: true, inviteLink, note: `Invite email sent to ${email}.` };
}

/** Re-send (regenerate) a pending invite for a member who hasn't accepted yet.
 *  Returns the link too, so if email isn't set up the admin can still share it. */
export async function resendInviteAction(userId: number): Promise<CreateResult> {
  const { meId, meName, tenantId } = await adminContext();
  const person = authDb
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, userId))
    .get();
  if (!person) return { ok: false, error: "User not found" };
  const mem = authDb
    .select({ role: memberships.role })
    .from(memberships)
    .where(and(eq(memberships.userId, userId), eq(memberships.tenantId, tenantId)))
    .get();
  if (!mem) return { ok: false, error: "Not a member of this clinic" };

  const token = createInvite({
    email: person.email,
    tenantId,
    userId,
    role: mem.role,
    invitedByUserId: meId,
  });
  const sent = await sendInviteEmail({
    email: person.email,
    token,
    role: mem.role,
    inviterName: meName,
  });
  const inviteLink = inviteAcceptUrl(token);
  if (!sent.ok) {
    return {
      ok: true,
      emailSent: false,
      inviteLink,
      note: `Couldn't email the invite (${sent.error}). Share the link instead.`,
    };
  }
  return { ok: true, emailSent: true, inviteLink, note: `Invite re-sent to ${person.email}.` };
}

const updateSchema = z.object({
  role: z.enum(["admin", "staff"]),
  isActive: z.boolean(),
});

/**
 * Update a member's per-clinic role / active flag. Name + email are identity-level
 * (shared across clinics) and are NOT editable here.
 */
export async function updateUserAction(
  userId: number,
  input: { role: Role; isActive: boolean },
): Promise<ActionResult> {
  const { tenantId } = await adminContext();
  const parsed = updateSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid" };
  }

  const mem = authDb
    .select()
    .from(memberships)
    .where(and(eq(memberships.userId, userId), eq(memberships.tenantId, tenantId)))
    .get();
  if (!mem) return { ok: false, error: "Not a member of this clinic" };

  // Don't let the last active admin of this clinic be demoted or deactivated.
  const losingAdmin =
    mem.role === "admin" && (parsed.data.role !== "admin" || !parsed.data.isActive);
  if (losingAdmin && otherActiveAdmins(tenantId, userId) === 0) {
    return {
      ok: false,
      error: "This is the only active admin — promote another admin first.",
    };
  }

  authDb
    .update(memberships)
    .set({ role: parsed.data.role, isActive: parsed.data.isActive })
    .where(eq(memberships.id, mem.id))
    .run();
  revalidatePath("/settings/users");
  return { ok: true };
}

/**
 * Change a member's login email. Auth-sensitive: `users.email` is the
 * identity key on the control-plane `users` table — globally unique and
 * shared across every tenant the person belongs to. Password + sessions are
 * untouched (an email change is not a credential reset).
 *
 * The actual guards (tenant-scope, validate/normalize, no-op, uniqueness,
 * update) live in applyMemberEmailUpdate (@/lib/users/emailUpdate) — a plain,
 * non-"use server" module, so it can never itself become a callable Server
 * Action endpoint. This wrapper is the only intended caller: it resolves
 * `tenantId` from the authenticated admin's own session (never from caller
 * input) before delegating.
 */
export async function updateMemberEmailAction(
  userId: number,
  newEmail: string,
): Promise<ActionResult> {
  const { meId, meIsPlatformAdmin, tenantId } = await adminContext(); // 1. requireAdmin() in the active tenant
  const shared = sharedIdentityError({
    actingUserId: meId,
    actingIsPlatformAdmin: meIsPlatformAdmin,
    tenantId,
    targetUserId: userId,
  });
  if (shared) return { ok: false, error: shared };
  const result = await applyMemberEmailUpdate(tenantId, userId, newEmail);
  if (result.ok) revalidatePath("/settings/users");
  return result;
}

const resetSchema = z.object({
  password: z.string().min(8, "Password must be at least 8 characters"),
  mustChange: z.boolean().optional(),
});

const STAFF_RESET_LINK_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours for admin-sent links

/**
 * Reset a team member's password directly. Allowed when the acting admin is a
 * platform admin OR administers every active business the target user belongs
 * to (e.g. an owner running both a gym and a clinic).
 */
export async function resetPasswordAction(
  userId: number,
  input: { password: string; mustChange?: boolean },
): Promise<ActionResult & { email?: string }> {
  const { meId, meIsPlatformAdmin, tenantId } = await adminContext();
  const parsed = resetSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid password." };
  }

  const mem = authDb
    .select({ id: memberships.id })
    .from(memberships)
    .where(and(eq(memberships.userId, userId), eq(memberships.tenantId, tenantId)))
    .get();
  if (!mem) return { ok: false, error: "Not a member of this business." };

  const target = authDb
    .select({ email: users.email, isActive: users.isActive })
    .from(users)
    .where(eq(users.id, userId))
    .get();
  if (!target) return { ok: false, error: "User not found." };
  if (!target.isActive) return { ok: false, error: "This account is disabled." };

  const shared = sharedIdentityError({
    actingUserId: meId,
    actingIsPlatformAdmin: meIsPlatformAdmin,
    tenantId,
    targetUserId: userId,
  });
  if (shared) return { ok: false, error: shared };

  authDb
    .update(users)
    .set({
      passwordHash: hashPassword(parsed.data.password),
      mustChangePassword: parsed.data.mustChange ?? false,
      updatedAt: new Date(),
    })
    .where(eq(users.id, userId))
    .run();

  // Revoke other live sessions so old credentials can't stay logged in; if an
  // admin resets their own password here, keep their current browser session.
  const currentToken = userId === meId ? (await cookies()).get(SESSION_COOKIE)?.value : undefined;
  authDb
    .delete(authSessions)
    .where(
      currentToken
        ? and(eq(authSessions.userId, userId), ne(authSessions.id, tokenKey(currentToken)))
        : eq(authSessions.userId, userId),
    )
    .run();

  // Clear any login rate-limit lockout for this email so the new password works immediately.
  resetRateLimit(`login:email:${target.email.toLowerCase()}`);

  revalidatePath("/settings/users");
  return { ok: true, email: target.email };
}

/**
 * Send a one-time password reset link to a team member's email. Works for any
 * active member of this business (including multi-business users the acting
 * admin doesn't fully manage, because the link goes strictly to the user's
 * own inbox and lets them choose their own password). Only returns the raw
 * link for manual copy when the acting admin has direct identity authority.
 */
export async function sendUserResetLinkAction(
  userId: number,
): Promise<
  | { ok: true; email: string; emailSent: boolean; resetLink?: string; note: string }
  | { ok: false; error: string }
> {
  const { meId, meIsPlatformAdmin, tenantId } = await adminContext();

  const mem = authDb
    .select({ id: memberships.id })
    .from(memberships)
    .where(and(eq(memberships.userId, userId), eq(memberships.tenantId, tenantId)))
    .get();
  if (!mem) return { ok: false, error: "Not a member of this business." };

  const target = authDb
    .select({ email: users.email, isActive: users.isActive })
    .from(users)
    .where(eq(users.id, userId))
    .get();
  if (!target) return { ok: false, error: "User not found." };
  if (!target.isActive) return { ok: false, error: "This account is disabled." };

  const canShareLink =
    sharedIdentityError({
      actingUserId: meId,
      actingIsPlatformAdmin: meIsPlatformAdmin,
      tenantId,
      targetUserId: userId,
    }) === null;

  const token = createUserResetToken(userId, STAFF_RESET_LINK_TTL_MS);
  const resetLink = `${getAppBaseUrl()}/reset-password?token=${encodeURIComponent(token)}`;
  const sent = await sendUserResetEmail(tenantId, target.email, token, { staffInitiated: true });
  resetRateLimit(`login:email:${target.email.toLowerCase()}`);

  if (!sent.ok) {
    if (canShareLink) {
      return {
        ok: true,
        email: target.email,
        emailSent: false,
        resetLink,
        note: `Email couldn't be sent (${sent.error}). Copy and share the reset link directly instead.`,
      };
    }
    return {
      ok: false,
      error: `Couldn't send reset email (${sent.error}). Check Settings > Email or ask them to use Forgot password.`,
    };
  }

  return {
    ok: true,
    email: target.email,
    emailSent: true,
    resetLink: canShareLink ? resetLink : undefined,
    note: `Password reset link emailed to ${target.email}.`,
  };
}

/**
 * Remove a person from the active clinic: deletes the MEMBERSHIP, never the
 * identity. They keep their login and any other clinics. (Deleting the orphaned
 * identity is a separate, deliberate step, not done here.)
 */
export async function removeMembershipAction(userId: number): Promise<ActionResult> {
  const { meId, tenantId } = await adminContext();
  if (meId === userId) {
    return { ok: false, error: "You can't remove yourself from a clinic" };
  }

  const mem = authDb
    .select()
    .from(memberships)
    .where(and(eq(memberships.userId, userId), eq(memberships.tenantId, tenantId)))
    .get();
  if (!mem) return { ok: false, error: "Not a member of this clinic" };

  if (mem.role === "admin" && mem.isActive && otherActiveAdmins(tenantId, userId) === 0) {
    return { ok: false, error: "Cannot remove the only active admin" };
  }

  authDb.delete(memberships).where(eq(memberships.id, mem.id)).run();
  revalidatePath("/settings/users");
  return { ok: true };
}
