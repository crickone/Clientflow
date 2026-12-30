import "server-only";

import { sql } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { readKey, setKey } from "@/lib/settings";
import { isSetupDismissed } from "@/lib/setup/steps";
import { getGmailConnection } from "@/lib/gmail";
import { getGoogleBusinessConnection } from "@/lib/google/business";
import { getStripeConnection } from "@/lib/stripe/connection";
import { getGoCardlessConnection } from "@/lib/gocardless/connection";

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
 * Strictly safe for established live tenants: returns false if onboarding was
 * already completed, setup was dismissed, OR the tenant already has live data
 * (clients, therapies, class schedules, or any connected integration).
 */
export function shouldRedirectToOnboarding(tenantId: number): boolean {
  if (getOnboardingCompletedAt()) return false;
  if (isSetupDismissed()) return false;

  try {
    const clientCount =
      db.select({ n: sql<number>`count(*)` }).from(schema.clients).get()?.n ?? 0;
    if (clientCount > 0) return false;

    const therapyCount =
      db.select({ n: sql<number>`count(*)` }).from(schema.therapies).get()?.n ?? 0;
    if (therapyCount > 0) return false;

    const scheduleCount =
      db.select({ n: sql<number>`count(*)` }).from(schema.classSchedules).get()?.n ?? 0;
    if (scheduleCount > 0) return false;

    if (
      getGmailConnection(tenantId) ||
      getGoogleBusinessConnection(tenantId) ||
      getStripeConnection(tenantId) ||
      getGoCardlessConnection(tenantId)
    ) {
      return false;
    }
  } catch {
    return false;
  }

  return true;
}
