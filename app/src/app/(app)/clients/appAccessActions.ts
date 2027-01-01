"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getCurrentMembership, listActiveMemberships, requireAdmin, requireUser } from "@/lib/auth";
import {
  assignClientNutritionPlan,
  assignClientWorkoutProgram,
  setClientWorkoutStartPosition,
  unassignClientNutritionPlan,
  unassignClientWorkoutProgram,
} from "@/lib/coaching/assignments";
import {
  bulkInviteClients,
  createStaffClientResetLink,
  enableClientLogin,
  inviteOrSendResetLink,
  removeClientLogin,
  resetClientPassword,
  setClientLoginActive,
  updateClientLoginEmail,
  type LoginResult,
  type StaffPasswordResetResult,
  type StaffResetLinkResult,
} from "@/lib/clientapp/identity";
import { authDb } from "@/lib/db/control";
import { tenants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";

const id = z.coerce.number().int().positive();

/**
 * Tenants the acting staff member is authorised to manage. Used to keep a
 * shared member's password synced across businesses owned/run by the SAME
 * operator (e.g. a gym + clinic under one roof), while never touching an
 * unrelated business's credential.
 */
async function staffManagedTenantIds(userId: number, isPlatformAdmin: boolean): Promise<number[]> {
  if (isPlatformAdmin) {
    return authDb
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.isActive, true))
      .all()
      .map((t) => t.id);
  }
  const active = await listActiveMemberships(userId);
  return active.map((m) => m.tenantId);
}

export async function sendClientLoginEmailAction(
  clientId: number,
  overrideEmail?: string,
): Promise<LoginResult & { email?: string; linkedExisting?: boolean }> {
  await requireUser();
  const membership = getCurrentMembership();
  if (!membership) return { ok: false, error: "Not signed in." };
  const cid = id.parse(clientId);

  const res = await inviteOrSendResetLink({
    tenantId: membership.tenant.id,
    clientId: cid,
    overrideEmail,
  });
  if (res.ok) revalidatePath(`/clients/${cid}`);
  return res;
}

export async function bulkInviteMembersAction(
  clientIds: number[] | null,
): Promise<{ ok: true; sent: number; skipped: number } | { ok: false; error: string }> {
  await requireAdmin();
  const m = getCurrentMembership();
  if (!m) return { ok: false, error: "Not signed in." };

  const res = await bulkInviteClients({ tenantId: m.tenant.id, clientIds });
  if (res.ok) revalidatePath("/clients");
  return res;
}

export async function enableClientLoginAction(
  clientId: number,
  email: string,
  password: string,
): Promise<
  LoginResult & {
    email?: string;
    syncedTenantCount?: number;
    hasUnlinkedOtherBusinesses?: boolean;
  }
> {
  const user = await requireUser();
  const membership = getCurrentMembership();
  if (!membership) return { ok: false, error: "Not signed in." };
  const p = id.safeParse(clientId);
  if (!p.success) return { ok: false, error: "Invalid client." };
  const allowedSyncTenantIds = await staffManagedTenantIds(user.id, Boolean(user.isPlatformAdmin));
  const res = enableClientLogin(p.data, String(email ?? ""), String(password ?? ""), {
    tenantId: membership.tenant.id,
    allowedSyncTenantIds,
  });
  if (res.ok) revalidatePath(`/clients/${p.data}`);
  return res;
}

export async function resetClientPasswordAction(
  clientId: number,
  password: string,
): Promise<StaffPasswordResetResult> {
  const user = await requireUser();
  const membership = getCurrentMembership();
  if (!membership) return { ok: false, error: "Not signed in." };
  const p = id.safeParse(clientId);
  if (!p.success) return { ok: false, error: "Invalid client." };
  const allowedSyncTenantIds = await staffManagedTenantIds(user.id, Boolean(user.isPlatformAdmin));
  const res = resetClientPassword(p.data, String(password ?? ""), {
    tenantId: membership.tenant.id,
    allowedSyncTenantIds,
  });
  if (res.ok) revalidatePath(`/clients/${p.data}`);
  return res;
}

export async function copyClientResetLinkAction(
  clientId: number,
  overrideEmail?: string,
): Promise<StaffResetLinkResult> {
  await requireUser();
  const membership = getCurrentMembership();
  if (!membership) return { ok: false, error: "Not signed in." };
  const p = id.safeParse(clientId);
  if (!p.success) return { ok: false, error: "Invalid client." };
  const res = await createStaffClientResetLink({
    tenantId: membership.tenant.id,
    clientId: p.data,
    overrideEmail,
  });
  if (res.ok) revalidatePath(`/clients/${p.data}`);
  return res;
}

export async function updateClientLoginEmailAction(
  clientId: number,
  email: string,
): Promise<LoginResult & { email?: string }> {
  await requireUser();
  const membership = getCurrentMembership();
  if (!membership) return { ok: false, error: "Not signed in." };
  const p = id.safeParse(clientId);
  if (!p.success) return { ok: false, error: "Invalid client." };
  const res = updateClientLoginEmail(p.data, String(email ?? ""), membership.tenant.id);
  if (res.ok) revalidatePath(`/clients/${p.data}`);
  return res;
}

export async function setClientLoginActiveAction(clientId: number, active: boolean) {
  await requireUser();
  const membership = getCurrentMembership();
  if (!membership) return;
  const p = id.safeParse(clientId);
  if (!p.success) return;
  setClientLoginActive(p.data, Boolean(active), membership.tenant.id);
  revalidatePath(`/clients/${p.data}`);
}

export async function removeClientLoginAction(clientId: number): Promise<LoginResult> {
  try {
    await requireAdmin();
  } catch {
    return { ok: false, error: "Only an admin can remove an app login." };
  }
  const membership = getCurrentMembership();
  if (!membership) return { ok: false, error: "Not signed in." };
  const p = id.safeParse(clientId);
  if (!p.success) return { ok: false, error: "Invalid client." };
  removeClientLogin(p.data, membership.tenant.id);
  revalidatePath(`/clients/${p.data}`);
  return { ok: true };
}

// ── assignment ────────────────────────────────────────────────────────────────

export async function assignNutritionAction(clientId: number, planId: number) {
  await requireUser();
  const c = id.safeParse(clientId);
  const pl = id.safeParse(planId);
  if (!c.success || !pl.success) return;
  await assignClientNutritionPlan(c.data, pl.data);
  revalidatePath(`/clients/${c.data}`);
}

export async function unassignNutritionAction(clientId: number, planId: number) {
  await requireUser();
  const c = id.safeParse(clientId);
  const pl = id.safeParse(planId);
  if (!c.success || !pl.success) return;
  unassignClientNutritionPlan(c.data, pl.data);
  revalidatePath(`/clients/${c.data}`);
}

export async function assignWorkoutAction(clientId: number, programId: number) {
  await requireUser();
  const c = id.safeParse(clientId);
  const pr = id.safeParse(programId);
  if (!c.success || !pr.success) return;
  await assignClientWorkoutProgram(c.data, pr.data);
  revalidatePath(`/clients/${c.data}`);
}

export async function unassignWorkoutAction(clientId: number, programId: number) {
  await requireUser();
  const c = id.safeParse(clientId);
  const pr = id.safeParse(programId);
  if (!c.success || !pr.success) return;
  unassignClientWorkoutProgram(c.data, pr.data);
  revalidatePath(`/clients/${c.data}`);
}

export async function setWorkoutStartPositionAction(
  clientId: number,
  programId: number,
  startDayPosition: number,
): Promise<{ ok: boolean }> {
  await requireUser();
  const c = id.safeParse(clientId);
  const pr = id.safeParse(programId);
  const pos = z.coerce.number().int().min(0).max(999).safeParse(startDayPosition);
  if (!c.success || !pr.success || !pos.success) return { ok: false };
  const res = setClientWorkoutStartPosition(c.data, pr.data, { dayPosition: pos.data });
  revalidatePath(`/clients/${c.data}`);
  return { ok: res.ok };
}
