"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";

import { api, ApiError } from "@/lib/api";
import { bust } from "@/lib/revalidate";

export type TenantActionName =
  | "suspend"
  | "reactivate"
  | "exempt"
  | "unexempt"
  | "charge-now"
  | "mark-paid"
  | "waive"
  | "comp"
  | "venue-type"
  | "apply-plan"
  | "grant-credits"
  | "suspend-marketing"
  | "resume-marketing"
  | "grant-ai-credits"
  | "ai-cap"
  | "suspend-ai"
  | "resume-ai"
  | "addon"
  | "grant-voice-credits"
  | "voice-cap"
  | "suspend-voice"
  | "resume-voice"
  | "email-included"
  | "offboard"
  | "restore"
  | "purge-now";

/**
 * Single funnel for every per-tenant billing action. Posts to the platform API
 * (which returns `{ok:true}` or a 400 `{ok:false,error}`), revalidates the
 * affected routes, and hands the client a `{ok,error?}` it can surface inline.
 * Never throws — a failed request becomes `{ok:false}`.
 */
export async function tenantAction(
  id: number,
  action: TenantActionName,
  body?: Record<string, unknown>,
  reason?: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const payload =
      reason !== undefined && reason.trim()
        ? { ...(body ?? {}), reason: reason.trim() }
        : (body ?? {});
    await api(`/tenants/${id}/${action}`, { method: "POST", body: payload });
    bust(id);
    revalidatePath(`/gyms/${id}`, "layout");
    revalidatePath("/gyms");
    revalidatePath("/");
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof ApiError ? err.message : "Action failed" };
  }
}

/**
 * "Open business": a dedicated action (not `tenantAction`) because success
 * hands back a one-time login URL rather than a bare `{ok}` — the platform
 * API mints the token server-side (guarded, service key + platform-admin
 * session) and this just relays it. The CLIENT is responsible for opening
 * that URL in a new tab; this action never redirects the console itself.
 */
export async function openTenant(
  id: number,
  reason: string,
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  try {
    const res = await api<{ ok: true; url: string }>(`/tenants/${id}/open`, {
      method: "POST",
      body: { reason },
    });
    bust(id);
    revalidatePath(`/gyms/${id}`, "layout"); // the "opened_by_admin" event now shows in Overview & Timeline
    revalidatePath("/gyms");
    revalidatePath("/");
    return { ok: true, url: res.url };
  } catch (err) {
    return { ok: false, error: err instanceof ApiError ? err.message : "Action failed" };
  }
}

/**
 * Grant email-marketing credits to a tenant — the console's first free-
 * numeric-input action (every other tenant action is a `ConfirmButton` with
 * fixed, pre-bound params). Bound as `grantCreditsAction.bind(null, tenant.id)`
 * so it drops straight into a `<form action={…}>` (the FormData becomes the
 * action's final argument), same idiom as settings/actions.ts's
 * `saveSettings`: parse the €-amount, convert to cents, call the tenant
 * action funnel (`POST /tenants/:id/grant-credits`), and surface feedback via
 * `?error=…` / `?granted=1` on the gym-detail page's own searchParams rather
 * than inline state (this isn't a client component).
 */
export async function grantCreditsAction(id: number, formData: FormData): Promise<void> {
  const eurosRaw = String(formData.get("euros") ?? "");
  const euros = parseFloat(eurosRaw);

  if (!Number.isFinite(euros) || euros <= 0 || euros > 10000) {
    redirect(`/gyms/${id}/money?error=${encodeURIComponent("Enter a valid credit amount between €0.01 and €10,000.")}`);
  }

  const cents = Math.round(euros * 100);
  const r = await tenantAction(id, "grant-credits", { cents });
  if (!r.ok) {
    redirect(`/gyms/${id}/money?error=${encodeURIComponent(r.error ?? "Failed to grant credits.")}`);
  }

  redirect(`/gyms/${id}/money?granted=1`);
}

/**
 * Grant prepaid AI credits to a tenant — same shape as `grantCreditsAction`,
 * just the AI ledger (`POST /tenants/:id/grant-ai-credits`). Uses its own
 * `?aiError=` / `?aiGranted=1` searchParams so feedback lands under the AI card,
 * not the email one. Bound as `grantAiCreditsAction.bind(null, tenant.id)`.
 */
export async function grantAiCreditsAction(id: number, formData: FormData): Promise<void> {
  const eurosRaw = String(formData.get("euros") ?? "");
  const euros = parseFloat(eurosRaw);

  if (!Number.isFinite(euros) || euros <= 0 || euros > 10000) {
    redirect(`/gyms/${id}/money?aiError=${encodeURIComponent("Enter a valid credit amount between €0.01 and €10,000.")}`);
  }

  const cents = Math.round(euros * 100);
  const r = await tenantAction(id, "grant-ai-credits", { cents });
  if (!r.ok) {
    redirect(`/gyms/${id}/money?aiError=${encodeURIComponent(r.error ?? "Failed to grant AI credits.")}`);
  }

  redirect(`/gyms/${id}/money?aiGranted=1`);
}

/**
 * Grant prepaid VOICE credits — same shape as the email/AI grant actions,
 * against the voice ledger. Its own `?voiceError=` / `?voiceGranted=1`
 * searchParams so feedback lands under the Voice card.
 */
export async function grantVoiceCreditsAction(id: number, formData: FormData): Promise<void> {
  const eurosRaw = String(formData.get("euros") ?? "");
  const euros = parseFloat(eurosRaw);

  if (!Number.isFinite(euros) || euros <= 0 || euros > 10000) {
    redirect(`/gyms/${id}/money?voiceError=${encodeURIComponent("Enter a valid credit amount between €0.01 and €10,000.")}`);
  }

  const cents = Math.round(euros * 100);
  const r = await tenantAction(id, "grant-voice-credits", { cents });
  if (!r.ok) {
    redirect(`/gyms/${id}/money?voiceError=${encodeURIComponent(r.error ?? "Failed to grant voice credits.")}`);
  }

  redirect(`/gyms/${id}/money?voiceGranted=1`);
}

/**
 * Set this tenant's monthly free AI allowance (euros in the form, cents on the
 * wire): the AI usage the platform absorbs each month before prepaid credits
 * are drawn. Only the console sets it; a business cannot change its own.
 */
export async function setAiCapAction(id: number, formData: FormData): Promise<void> {
  const euros = parseFloat(String(formData.get("euros") ?? ""));

  if (!Number.isFinite(euros) || euros < 1 || euros > 1000) {
    redirect(`/gyms/${id}/money?aiError=${encodeURIComponent("Enter an allowance between 1 and 1000 euros.")}`);
  }

  const r = await tenantAction(id, "ai-cap", { capCents: Math.round(euros * 100) });
  if (!r.ok) {
    redirect(`/gyms/${id}/money?aiError=${encodeURIComponent(r.error ?? "Failed to set the AI allowance.")}`);
  }

  redirect(`/gyms/${id}/money?aiSaved=1`);
}

/**
 * Set this tenant's monthly voice SPEND cap (euros in the form, cents on the
 * wire) — the runaway-dialler backstop, not an allowance.
 */
export async function setVoiceCapAction(id: number, formData: FormData): Promise<void> {
  const eurosRaw = String(formData.get("euros") ?? "");
  const euros = parseFloat(eurosRaw);

  if (!Number.isFinite(euros) || euros < 0 || euros > 5000) {
    redirect(`/gyms/${id}/money?voiceError=${encodeURIComponent("Enter a valid cap between €0 and €5,000.")}`);
  }

  const r = await tenantAction(id, "voice-cap", { capCents: Math.round(euros * 100) });
  if (!r.ok) {
    redirect(`/gyms/${id}/money?voiceError=${encodeURIComponent(r.error ?? "Failed to set the voice cap.")}`);
  }

  redirect(`/gyms/${id}/money?voiceSaved=1`);
}
