import "server-only";

import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import type { TenantDb } from "@/lib/db/tenant";
import { membershipBillingEvents } from "@/lib/db/schema";
import type { RecurringBillingRail } from "./billingModel";

type DbReader = Pick<TenantDb, "select">;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Storage key for `membership_billing_events`.
 * Existing SQLite columns keep their original names (`stripe_event_id` and
 * `stripe_invoice_id`) to avoid schema migrations across live tenant databases;
 * Stripe IDs stay unprefixed for compatibility with existing rows and GoCardless
 * IDs are namespaced with `gc:`. No caller outside this module sees those
 * storage details.
 */
export function billingEventKey(rail: RecurringBillingRail, eventId: string): string {
  return rail === "gocardless" ? `gc:${eventId}` : eventId;
}

export function isBillingEventRecorded(
  rail: RecurringBillingRail,
  eventId: string,
  database: DbReader = db,
): boolean {
  const key = billingEventKey(rail, eventId);
  const row = database
    .select({ id: membershipBillingEvents.id })
    .from(membershipBillingEvents)
    .where(eq(membershipBillingEvents.stripeEventId, key))
    .get();
  return Boolean(row);
}

export interface ClaimBillingEventInput {
  rail: RecurringBillingRail;
  eventId: string;
  externalRefId?: string | null;
  clientMembershipId: number | null;
  eventType: string;
  amountCents?: number;
  status: string;
}

/**
 * Atomically claim one webhook/billing event inside a transaction.
 * Returns true on first claim, false when already processed.
 */
export function claimBillingEvent(tx: Tx, input: ClaimBillingEventInput): boolean {
  const res = tx
    .insert(membershipBillingEvents)
    .values({
      stripeEventId: billingEventKey(input.rail, input.eventId),
      stripeInvoiceId: input.externalRefId ?? null,
      clientMembershipId: input.clientMembershipId,
      eventType: input.eventType,
      amountCents: input.amountCents ?? 0,
      status: input.status,
    })
    .onConflictDoNothing({ target: membershipBillingEvents.stripeEventId })
    .run();
  return res.changes === 1;
}
