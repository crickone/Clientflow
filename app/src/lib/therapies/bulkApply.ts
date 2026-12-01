import "server-only";

import { eq, inArray } from "drizzle-orm";

import { db } from "@/lib/db";
import { activityLog, therapies } from "@/lib/db/schema";
import { getSettings, getVenueType } from "@/lib/settings";
import { getVocab } from "@/lib/vocabulary";
import {
  checkBulkChanges,
  planBulkUpdate,
  type BulkPlan,
  type BulkTherapyInput,
  type BulkTherapyRow,
  type Noun,
} from "./bulk";

/**
 * Changes several treatments at once, in the current tenant. The one write
 * path behind the bulk edit dialog's server action and Adonis's
 * update_therapies tool. The rules are ./bulk's (the single editor's checks);
 * every change lands in one transaction, with one activity entry.
 */

export type BulkApplyResult =
  | { ok: true; changed: number; matched: number; lines: string[]; names: string[] }
  | { ok: false; error: string };

/** The tenant's word for a treatment, lower case: "therapy" / "therapies". */
export function therapyNoun(): Noun {
  try {
    const v = getVocab(getVenueType());
    return { one: v.service.toLowerCase(), many: v.services.toLowerCase() };
  } catch {
    return { one: "treatment", many: "treatments" };
  }
}

/** The rows by id, in list order. */
export function loadTherapyRows(ids?: number[]): BulkTherapyRow[] {
  const q = db.select().from(therapies);
  const rows = ids ? (ids.length === 0 ? [] : q.where(inArray(therapies.id, ids)).all()) : q.all();
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    defaultDurationMinutes: r.defaultDurationMinutes,
    defaultPriceEur: r.defaultPriceEur,
    isActive: r.isActive,
    staffing: r.staffing,
    slotIntervalMinutes: r.slotIntervalMinutes,
    slotOffsetMinutes: r.slotOffsetMinutes,
    bufferMinutes: r.bufferMinutes,
  }));
}

/** The plan for these rows, without writing anything. `noun` is the tenant's word (therapyNoun), read once by the caller. */
export function previewBulkUpdate(
  rows: BulkTherapyRow[],
  input: BulkTherapyInput,
  noun: Noun = therapyNoun(),
): { ok: true; value: BulkPlan } | { ok: false; error: string } {
  const checked = checkBulkChanges(input);
  if (!checked.ok) return checked;
  return planBulkUpdate(rows, checked.value, { businessGapMinutes: getSettings().bufferMinutes, noun });
}

/**
 * Applies `input` to the treatments with these ids. Ids that do not exist
 * are refused, so a stale tick never changes something else.
 */
export function applyBulkTherapyUpdate(
  ids: number[],
  input: BulkTherapyInput,
  opts: { source: "settings" | "adonis"; noun?: Noun },
): BulkApplyResult {
  const noun = opts.noun ?? therapyNoun();
  const unique = [...new Set(ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (unique.length === 0) return { ok: false, error: "Tick at least one treatment." };
  const rows = loadTherapyRows(unique);
  if (rows.length !== unique.length) return { ok: false, error: "Some of the ticked treatments no longer exist. Reload and try again." };
  const plan = previewBulkUpdate(rows, input, noun);
  if (!plan.ok) return plan;
  const { updates, lines } = plan.value;
  const names = rows.map((r) => r.name);
  if (updates.length === 0) return { ok: true, changed: 0, matched: rows.length, lines, names };

  db.transaction((tx) => {
    for (const u of updates) tx.update(therapies).set(u.set).where(eq(therapies.id, u.id)).run();
    tx.insert(activityLog)
      .values({
        type: "therapies.bulk_update",
        message: `Changed ${updates.length} of ${rows.length} ${rows.length === 1 ? noun.one : noun.many}: ${lines.join("; ")}`,
        meta: JSON.stringify({ source: opts.source, therapyIds: updates.map((u) => u.id), lines }),
      })
      .run();
  });

  return { ok: true, changed: updates.length, matched: rows.length, lines, names };
}
