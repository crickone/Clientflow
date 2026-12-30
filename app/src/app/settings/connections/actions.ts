"use server";

import { revalidatePath } from "next/cache";

import { getCurrentMembership, requireAdmin } from "@/lib/auth";
import { isRecurringBillingRail } from "@/lib/memberships/billingModel";
import { setTenantBillingRail, type SetBillingRailResult } from "@/lib/memberships/billingRail";

export async function setRecurringBillingRailAction(
  rail: string,
): Promise<SetBillingRailResult> {
  await requireAdmin();
  const membership = getCurrentMembership();
  if (!membership) {
    return { ok: false, code: "not_connected", error: "No active business selected." };
  }
  if (!isRecurringBillingRail(rail)) {
    return { ok: false, code: "not_connected", error: "Invalid recurring billing rail." };
  }

  const res = await setTenantBillingRail(membership.tenant.id, rail);
  if (res.ok) {
    revalidatePath("/settings/connections");
    revalidatePath("/settings/integrations/stripe");
    revalidatePath("/settings/integrations/gocardless");
    revalidatePath("/memberships");
    revalidatePath("/app/membership");
  }
  return res;
}
