"use server";

import { revalidatePath } from "next/cache";

import { getCurrentMembership, requireAdmin } from "@/lib/auth";
import { listCreditors } from "@/lib/gocardless/api";
import {
  getGoCardlessAccessToken,
  removeGoCardlessConnection,
  updateGoCardlessCreditor,
} from "@/lib/gocardless/connection";
import { logActivity } from "@/lib/queries";

export async function refreshGoCardlessAction(): Promise<{ ok: boolean; error?: string }> {
  await requireAdmin();
  const tenantId = getCurrentMembership()!.tenant.id;
  const auth = getGoCardlessAccessToken(tenantId);
  if (!auth) return { ok: false, error: "GoCardless is not connected." };
  const res = await listCreditors(auth.environment, auth.token);
  if (!res.ok) return { ok: false, error: res.error };
  const primary = res.data[0];
  if (primary) updateGoCardlessCreditor(tenantId, primary);
  revalidatePath("/settings/integrations/gocardless");
  return { ok: true };
}

export async function disconnectGoCardlessAction(): Promise<{ ok: true }> {
  const me = await requireAdmin();
  const tenantId = getCurrentMembership()!.tenant.id;
  const auth = getGoCardlessAccessToken(tenantId);
  if (auth) {
    removeGoCardlessConnection(tenantId);
    await logActivity("gocardless_disconnected", `GoCardless disconnected by ${me.email}`, {
      organisationId: auth.organisationId,
    });
  }
  revalidatePath("/settings/integrations/gocardless");
  revalidatePath("/settings");
  return { ok: true };
}
