"use server";

import { eq } from "drizzle-orm";

import { createSession, listActiveMemberships } from "@/lib/auth";
import { authDb } from "@/lib/db/control";
import { users } from "@/lib/db/schema";
import { resetRateLimit } from "@/lib/rateLimit";
import {
  completeUserReset,
  resolveUserForResetToken,
} from "@/lib/userPasswordReset";

export type CompletePasswordResetActionResult =
  | { ok: true; redirect: string }
  | { ok: false; error: string };

/**
 * Set a new password from a reset token and sign the user straight into
 * Adonis (matching the member-app reset flow so they don't have to re-type
 * credentials they just created).
 */
export async function completePasswordResetAction(
  token: string,
  password: string,
): Promise<CompletePasswordResetActionResult> {
  const cleanToken = String(token ?? "");
  const cleanPassword = String(password ?? "");
  const target = resolveUserForResetToken(cleanToken);

  const res = completeUserReset(cleanToken, cleanPassword);
  if (!res.ok) return res;

  if (!target) {
    return { ok: true, redirect: "/login?reset=1" };
  }

  resetRateLimit(`login:email:${target.email.toLowerCase()}`);

  const active = await listActiveMemberships(target.userId);
  if (active.length === 0) {
    return { ok: true, redirect: "/login?reset=1" };
  }

  const activeTenantId = active.length === 1 ? active[0].tenantId : null;
  await createSession(target.userId, activeTenantId);
  authDb
    .update(users)
    .set({ lastLoginAt: new Date() })
    .where(eq(users.id, target.userId))
    .run();

  return {
    ok: true,
    redirect: activeTenantId == null ? "/select-account" : "/dashboard",
  };
}
