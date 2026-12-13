"use server";

import { revalidatePath } from "next/cache";
import { eq, inArray } from "drizzle-orm";
import { z } from "zod";

import { getCurrentMembership, requireAdmin, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { clients } from "@/lib/db/schema";
import {
  assignNutrition,
  assignWorkout,
  createClientCredential,
  enableClientLogin,
  getClientLogin,
  removeClientLogin,
  resetClientPassword,
  setClientLoginActive,
  unassignNutrition,
  unassignWorkout,
  type LoginResult,
} from "@/lib/clientAccess";
import { sendClientAppInvite, sendClientPasswordLink } from "@/lib/clientPasswordReset";
import { hasEmailApiKey, isEmailConfigured } from "@/lib/email";
import { logActivity } from "@/lib/queries";
import { fireTrigger } from "@/lib/automations";

const id = z.coerce.number().int().positive();

/**
 * Email the member a branded single-use link to create or reset their app
 * password (`/app/reset?token=...`). If they don't have a credential yet but
 * have an email on file, provisions their credential first. Never overwrites
 * a working password before they open the link, and falls back to the platform
 * sender if the tenant's own mailbox isn't connected.
 */
export async function sendClientLoginEmailAction(
  clientId: number,
  overrideEmail?: string,
): Promise<LoginResult & { email?: string }> {
  await requireUser();
  const membership = getCurrentMembership();
  if (!membership) return { ok: false, error: "Not signed in." };
  const tenantId = membership.tenant.id;
  const cid = id.parse(clientId);

  if (!isEmailConfigured() && !hasEmailApiKey()) {
    return { ok: false, error: "Email isn't set up yet — connect Gmail or Resend in Settings → Email." };
  }

  let login = getClientLogin(cid);
  let mode: "invite" | "staff_reset" = "staff_reset";

  if (!login) {
    const client = db.select({ email: clients.email }).from(clients).where(eq(clients.id, cid)).get();
    const targetEmail = (overrideEmail ?? client?.email ?? "").trim().toLowerCase();
    if (!targetEmail.includes("@")) {
      return { ok: false, error: "Add a valid email address for this member first." };
    }
    const cred = createClientCredential(tenantId, cid, targetEmail);
    if (!cred.ok) {
      return {
        ok: false,
        error: cred.reason === "email-taken" ? "That email is already used by another login." : "Enter a valid email.",
      };
    }
    login = getClientLogin(cid);
    mode = "invite";
  } else {
    if (!login.isActive) {
      setClientLoginActive(cid, true);
    }
    if (login.mustChangePassword && !login.lastLoginAt) {
      mode = "invite";
    }
  }

  if (!login) return { ok: false, error: "Could not create app login." };

  const res = await sendClientPasswordLink(tenantId, login.id, login.email, mode);
  if (!res.ok) {
    return { ok: false, error: res.error };
  }
  await logActivity(
    "client.app_invite",
    mode === "invite"
      ? `App password setup email sent to ${login.email}`
      : `App password reset link emailed to ${login.email}`,
    { clientId: cid },
  );
  revalidatePath(`/clients/${cid}`);
  return { ok: true, email: login.email };
}

/**
 * Migration bulk-invite: for the given clients (or ALL when `clientIds` is null)
 * that have an email and no existing app credential, mint a credential and email
 * a "set your password" link. Tenant is the authed admin's — never client-supplied.
 * Skips: no email, email already used by another login, or already has a login.
 */
export async function bulkInviteMembersAction(
  clientIds: number[] | null,
): Promise<{ ok: true; sent: number; skipped: number } | { ok: false; error: string }> {
  await requireAdmin();
  const m = getCurrentMembership();
  if (!m) return { ok: false, error: "Not signed in." };
  const tenantId = m.tenant.id;
  if (!isEmailConfigured() && !hasEmailApiKey()) {
    return { ok: false, error: "Email isn't set up yet — connect Gmail or Resend in Settings → Email." };
  }

  const ids = Array.isArray(clientIds)
    ? clientIds.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0)
    : null;

  let rows: Array<{ id: number; email: string | null }>;
  if (ids === null) {
    rows = db.select({ id: clients.id, email: clients.email }).from(clients).all();
  } else if (ids.length === 0) {
    rows = [];
  } else {
    rows = db.select({ id: clients.id, email: clients.email }).from(clients).where(inArray(clients.id, ids)).all();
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
      // email taken by another login, invalid, or the member already has a login
      skipped++;
      continue;
    }
    const res = await sendClientAppInvite(tenantId, cred.credentialId, email);
    if (res.ok) sent++;
    else skipped++;
  }

  revalidatePath("/clients");
  return { ok: true, sent, skipped };
}

export async function enableClientLoginAction(clientId: number, email: string, password: string): Promise<LoginResult> {
  await requireUser();
  const p = id.safeParse(clientId);
  if (!p.success) return { ok: false, error: "Invalid client." };
  const res = enableClientLogin(p.data, String(email ?? ""), String(password ?? ""));
  revalidatePath(`/clients/${p.data}`);
  return res;
}

export async function resetClientPasswordAction(clientId: number, password: string): Promise<LoginResult> {
  await requireAdmin();
  const p = id.safeParse(clientId);
  if (!p.success) return { ok: false, error: "Invalid client." };
  const res = resetClientPassword(p.data, String(password ?? ""));
  revalidatePath(`/clients/${p.data}`);
  return res;
}

export async function setClientLoginActiveAction(clientId: number, active: boolean) {
  await requireUser();
  const p = id.safeParse(clientId);
  if (!p.success) return;
  setClientLoginActive(p.data, Boolean(active));
  revalidatePath(`/clients/${p.data}`);
}

export async function removeClientLoginAction(clientId: number) {
  await requireAdmin();
  const p = id.safeParse(clientId);
  if (!p.success) return;
  removeClientLogin(p.data);
  revalidatePath(`/clients/${p.data}`);
}

// ── assignment ────────────────────────────────────────────────────────────────

export async function assignNutritionAction(clientId: number, planId: number) {
  await requireUser();
  const c = id.safeParse(clientId);
  const pl = id.safeParse(planId);
  if (!c.success || !pl.success) return;
  assignNutrition(c.data, pl.data);
  await fireTrigger("nutrition_plan_added", c.data);
  revalidatePath(`/clients/${c.data}`);
}
export async function unassignNutritionAction(clientId: number, planId: number) {
  await requireUser();
  const c = id.safeParse(clientId);
  const pl = id.safeParse(planId);
  if (!c.success || !pl.success) return;
  unassignNutrition(c.data, pl.data);
  revalidatePath(`/clients/${c.data}`);
}
export async function assignWorkoutAction(clientId: number, programId: number) {
  await requireUser();
  const c = id.safeParse(clientId);
  const pr = id.safeParse(programId);
  if (!c.success || !pr.success) return;
  assignWorkout(c.data, pr.data);
  await fireTrigger("workout_plan_added", c.data);
  revalidatePath(`/clients/${c.data}`);
}
export async function unassignWorkoutAction(clientId: number, programId: number) {
  await requireUser();
  const c = id.safeParse(clientId);
  const pr = id.safeParse(programId);
  if (!c.success || !pr.success) return;
  unassignWorkout(c.data, pr.data);
  revalidatePath(`/clients/${c.data}`);
}
