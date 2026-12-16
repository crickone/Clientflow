"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getCurrentMembership, requireAdmin, requireUser } from "@/lib/auth";
import {
  assignNutritionPlan,
  assignWorkoutProgram,
  setClientProgramStartPosition,
  unassignNutritionPlan,
  unassignWorkoutProgram,
} from "@/lib/clientApp";
import {
  bulkInviteClients,
  enableClientLogin,
  inviteOrSendResetLink,
  removeClientLogin,
  resetClientPassword,
  setClientLoginActive,
  type LoginResult,
} from "@/lib/clientapp/identity";
import { fireTrigger } from "@/lib/automations";

const id = z.coerce.number().int().positive();

export async function sendClientLoginEmailAction(
  clientId: number,
  overrideEmail?: string,
): Promise<LoginResult & { email?: string }> {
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
  assignNutritionPlan(c.data, pl.data);
  await fireTrigger("nutrition_plan_added", c.data);
  revalidatePath(`/clients/${c.data}`);
}

export async function unassignNutritionAction(clientId: number, planId: number) {
  await requireUser();
  const c = id.safeParse(clientId);
  const pl = id.safeParse(planId);
  if (!c.success || !pl.success) return;
  unassignNutritionPlan(c.data, pl.data);
  revalidatePath(`/clients/${c.data}`);
}

export async function assignWorkoutAction(clientId: number, programId: number) {
  await requireUser();
  const c = id.safeParse(clientId);
  const pr = id.safeParse(programId);
  if (!c.success || !pr.success) return;
  assignWorkoutProgram(c.data, pr.data);
  await fireTrigger("workout_plan_added", c.data);
  revalidatePath(`/clients/${c.data}`);
}

export async function unassignWorkoutAction(clientId: number, programId: number) {
  await requireUser();
  const c = id.safeParse(clientId);
  const pr = id.safeParse(programId);
  if (!c.success || !pr.success) return;
  unassignWorkoutProgram(c.data, pr.data);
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
  const ok = setClientProgramStartPosition(c.data, pr.data, pos.data);
  revalidatePath(`/clients/${c.data}`);
  return { ok };
}
