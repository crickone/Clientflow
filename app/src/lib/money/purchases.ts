import "server-only";

import { and, eq, gt, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import type { TenantDb } from "@/lib/db/tenant";
import { payments } from "@/lib/db/schema";

/**
 * How many purchases a client has made, for the lead's move (one = won, two
 * = repeat customer, lib/pipeline/index.ts onPaymentRecorded & recomputeLapsed).
 *
 * One money event is one purchase, however many payment rows it wrote
 * (lib/money/record.ts): a package part-paid by a gift voucher is a voucher
 * row and a card row for the same package; a booking whose voucher leaves a
 * rest is two rows for the same appointment. So rows over €0 are counted
 * once per appointment, else once per package, else one each (a payment
 * logged by hand). A €0 row (a session paid from a prepaid package) is no
 * purchase.
 */
export function purchaseCount(
  clientId: number,
  conn: Pick<TenantDb, "select"> = db,
): number {
  const row = conn
    .select({
      n: sql<number>`count(distinct case
        when ${payments.appointmentId} is not null then 'a' || ${payments.appointmentId}
        when ${payments.packageId} is not null then 'p' || ${payments.packageId}
        else 'x' || ${payments.id} end)`,
    })
    .from(payments)
    .where(and(eq(payments.clientId, clientId), gt(payments.amountEur, 0)))
    .get();
  return Number(row?.n ?? 0);
}
