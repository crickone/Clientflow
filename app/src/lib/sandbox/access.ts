import "server-only";

import { isModuleOn } from "@/lib/features";
import { getFeatureFlagsForTenant } from "@/lib/settings";

/**
 * Whether E2B sandbox execution is configured in this deployment.
 * Fails closed when E2B_API_KEY is missing or blank so studios without
 * E2B configured never see broken sandbox tools.
 */
export function sandboxConfigured(): boolean {
  return Boolean(process.env.E2B_API_KEY?.trim());
}

/**
 * Default E2B template alias/id built from `sandbox/e2b/e2b.Dockerfile`.
 * Can be overridden with `E2B_TEMPLATE_ID` (e.g. a pinned build id).
 */
export function sandboxTemplateId(): string {
  return process.env.E2B_TEMPLATE_ID?.trim() || "adonis-studio";
}

/**
 * Whether this tenant may use Adonis Sandbox Studio (both `E2B_API_KEY`
 * configured and the `adonis_sandbox` feature flag on for the tenant).
 * Fails closed on any settings read failure.
 */
export function sandboxEnabled(tenantId: number): boolean {
  if (!sandboxConfigured()) return false;
  try {
    return isModuleOn(getFeatureFlagsForTenant(tenantId), "adonis_sandbox");
  } catch (err) {
    console.error("[sandbox] module flags unreadable:", err);
    return false;
  }
}
