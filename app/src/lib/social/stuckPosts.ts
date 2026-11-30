/**
 * A scheduled post left in "posting". publishRow sets the status and
 * last_attempt_at before it calls Meta; a restart mid-post left the row
 * there for good, because the ticker only picks "scheduled" rows. Pure, so
 * the rule is tested on its own; lib/social/schedule.ts applies it on every
 * ticker run.
 */

export const STUCK_POSTING_MS = 15 * 60 * 1000;
export const INTERRUPTED_MESSAGE = "Interrupted, try again";

export function isStuckPosting(row: { status: string; lastAttemptAt: Date | null; scheduledFor: Date }, now: number): boolean {
  if (row.status !== "posting") return false;
  // last_attempt_at is when it started posting; the booked time stands in for a row without one.
  const started = (row.lastAttemptAt ?? row.scheduledFor).getTime();
  return now - started > STUCK_POSTING_MS;
}
