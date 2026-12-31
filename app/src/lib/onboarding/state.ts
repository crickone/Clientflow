import "server-only";

import { sql } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { runWithTenant } from "@/lib/db/tenant";
import {
  getTenantIntegrationStanding,
  hasAnyActiveIntegration,
} from "@/lib/integrations/standing";
import { readKey, readKeyForTenant, setKey } from "@/lib/settings";

const ONBOARDING_COMPLETED_KEY = "onboarding_completed_at";

export function getOnboardingCompletedAt(): string | null {
  return readKey<string | null>(ONBOARDING_COMPLETED_KEY, null);
}

export function markOnboardingCompleted(): void {
  setKey(ONBOARDING_COMPLETED_KEY, new Date().toISOString());
}

/**
 * Decide whether a signed-in admin landing on `/dashboard` should be guided
 * through the full-screen first-sign-in `/onboarding` wizard.
 *
 * Strictly safe and tenant-scoped: runs every DB and settings read against
 * `tenantId` (never ambient request state) and returns false if onboarding was
 * completed, setup was dismissed, OR the tenant already has live data
 * (clients, therapies, class schedules, or any active integration across all 10
 * tools).
 */
export function shouldRedirectToOnboarding(tenantId: number): boolean {
  if (readKeyForTenant<string | null>(tenantId, ONBOARDING_COMPLETED_KEY, null)) {
    return false;
  }
  if (readKeyForTenant<boolean>(tenantId, "setup_complete", false) === true) {
    return false;
  }

  try {
    if (hasAnyActiveIntegration(getTenantIntegrationStanding(tenantId))) {
      return false;
    }

    return runWithTenant(tenantId, () => {
      const clientCount =
        db.select({ n: sql<number>`count(*)` }).from(schema.clients).get()?.n ?? 0;
      if (clientCount > 0) return false;

      const therapyCount =
        db.select({ n: sql<number>`count(*)` }).from(schema.therapies).get()?.n ?? 0;
      if (therapyCount > 0) return false;

      const scheduleCount =
        db.select({ n: sql<number>`count(*)` }).from(schema.classSchedules).get()?.n ?? 0;
      if (scheduleCount > 0) return false;

      return true;
    });
  } catch {
    return false;
  }
}
