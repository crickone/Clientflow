"use server";

import { revalidatePath } from "next/cache";

import { api, ApiError } from "@/lib/api";
import { bust } from "@/lib/revalidate";

/** Trigger a safe, idempotent background job (`health_snapshot` or `lapse_sweep`). */
export async function triggerJobAction(
  key: "health_snapshot" | "lapse_sweep",
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await api("/jobs", { method: "POST", body: { key } });
    bust();
    revalidatePath("/jobs");
    revalidatePath("/health");
    revalidatePath("/inbox");
    revalidatePath("/");
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof ApiError ? err.message : "Could not run that job." };
  }
}
