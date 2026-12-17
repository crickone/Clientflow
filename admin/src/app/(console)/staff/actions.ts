"use server";

import { revalidatePath } from "next/cache";

import { api, ApiError } from "@/lib/api";
import { bust } from "@/lib/revalidate";
import type { PlatformRole } from "@/lib/types";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Change a platform staff member's console role (owner-gated in the API). */
export async function setStaffRoleAction(
  userId: number,
  role: PlatformRole,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (role !== "owner" && role !== "manager") {
    return { ok: false, error: "Pick a valid role." };
  }
  try {
    await api("/staff", { method: "PATCH", body: { userId, role } });
  } catch (err) {
    return { ok: false, error: err instanceof ApiError ? err.message : "Could not change that role." };
  }
  bust();
  revalidatePath("/staff");
  return { ok: true };
}

/** Invite or promote a user into the platform console (owner-gated in the API). */
export async function inviteStaffAction(input: {
  email: string;
  role: PlatformRole;
  name?: string;
}): Promise<{ ok: true; existing: boolean; tempPassword?: string } | { ok: false; error: string }> {
  const email = input.email.trim();
  const name = input.name?.trim();
  if (!EMAIL_RE.test(email)) {
    return { ok: false, error: "Enter a valid email address." };
  }
  if (input.role !== "owner" && input.role !== "manager") {
    return { ok: false, error: "Pick a valid role." };
  }
  try {
    const res = await api<{ ok: true; existing: boolean; tempPassword?: string }>("/staff", {
      method: "POST",
      body: { email, role: input.role, ...(name ? { name } : {}) },
    });
    bust();
    revalidatePath("/staff");
    return { ok: true, existing: Boolean(res.existing), tempPassword: res.tempPassword };
  } catch (err) {
    return { ok: false, error: err instanceof ApiError ? err.message : "Could not invite staff member." };
  }
}

/** Revoke a user's platform console access and clear their console sessions (owner-gated in the API). */
export async function revokeStaffAction(
  userId: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await api(`/staff?userId=${encodeURIComponent(String(userId))}`, { method: "DELETE" });
  } catch (err) {
    return { ok: false, error: err instanceof ApiError ? err.message : "Could not revoke access." };
  }
  bust();
  revalidatePath("/staff");
  return { ok: true };
}
