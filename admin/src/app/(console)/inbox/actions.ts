"use server";

import { revalidatePath } from "next/cache";

import { api, ApiError } from "@/lib/api";
import { bust } from "@/lib/revalidate";

export type AlertOpBody =
  | { id: number; op: "ack" | "unack" }
  | { id: number; op: "snooze"; until: number }
  | { id: number; op: "assign"; userId: number | null };

export async function alertAction(body: AlertOpBody): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await api("/alerts", { method: "POST", body });
    bust();
    revalidatePath("/inbox");
    revalidatePath("/", "layout");
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof ApiError ? err.message : "That did not work." };
  }
}

export async function inboxTaskDoneAction(
  id: number,
  done: boolean,
  tenantId?: number | null,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await api("/tasks", { method: "PATCH", body: { id, done } });
    if (tenantId) bust(tenantId);
    revalidatePath("/inbox");
    if (tenantId) revalidatePath(`/gyms/${tenantId}`);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof ApiError ? err.message : "Could not update task." };
  }
}

export async function inboxTaskDeleteAction(
  id: number,
  tenantId?: number | null,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await api(`/tasks?id=${id}`, { method: "DELETE" });
    if (tenantId) bust(tenantId);
    revalidatePath("/inbox");
    if (tenantId) revalidatePath(`/gyms/${tenantId}`);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof ApiError ? err.message : "Could not delete task." };
  }
}
