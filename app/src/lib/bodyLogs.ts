import "server-only";

import { and, desc, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { clientBodyLogs } from "@/lib/db/schema";
import { dateKey } from "@/lib/trainingProgress";
import { timestampForDay, type BodyLogEntry, type ValidBodyLogInput } from "@/lib/bodyLogsModel";

/**
 * Longitudinal weigh-ins & tape measurements logged by clients (or coaches),
 * stored in the current tenant's `client_body_logs` table.
 */

export function listBodyLogs(clientId: number, limit = 90): BodyLogEntry[] {
  return db
    .select({
      id: clientBodyLogs.id,
      loggedAt: clientBodyLogs.loggedAt,
      day: clientBodyLogs.day,
      weightKg: clientBodyLogs.weightKg,
      waistCm: clientBodyLogs.waistCm,
      hipsCm: clientBodyLogs.hipsCm,
      chestCm: clientBodyLogs.chestCm,
      armCm: clientBodyLogs.armCm,
      thighCm: clientBodyLogs.thighCm,
      notes: clientBodyLogs.notes,
    })
    .from(clientBodyLogs)
    .where(eq(clientBodyLogs.clientId, clientId))
    .orderBy(desc(clientBodyLogs.loggedAt), desc(clientBodyLogs.id))
    .limit(limit)
    .all();
}

export function addBodyLog(clientId: number, input: ValidBodyLogInput): BodyLogEntry {
  const now = Date.now();
  const today = dateKey(now);
  const day = input.day ?? today;
  const loggedAt = day === today ? now : timestampForDay(day, now);

  const [row] = db
    .insert(clientBodyLogs)
    .values({
      clientId,
      loggedAt,
      day,
      weightKg: input.weightKg,
      waistCm: input.waistCm,
      hipsCm: input.hipsCm,
      chestCm: input.chestCm,
      armCm: input.armCm,
      thighCm: input.thighCm,
      notes: input.notes,
      createdAt: now,
    })
    .returning({
      id: clientBodyLogs.id,
      loggedAt: clientBodyLogs.loggedAt,
      day: clientBodyLogs.day,
      weightKg: clientBodyLogs.weightKg,
      waistCm: clientBodyLogs.waistCm,
      hipsCm: clientBodyLogs.hipsCm,
      chestCm: clientBodyLogs.chestCm,
      armCm: clientBodyLogs.armCm,
      thighCm: clientBodyLogs.thighCm,
      notes: clientBodyLogs.notes,
    })
    .all();

  return row;
}

export function deleteBodyLog(clientId: number, id: number): boolean {
  return (
    db
      .delete(clientBodyLogs)
      .where(and(eq(clientBodyLogs.id, id), eq(clientBodyLogs.clientId, clientId)))
      .run().changes > 0
  );
}
