/**
 * Cumulative email delivery stats by distinct send, pure (no DB; tested in
 * sendStatsModel.test.ts). The loader is ./sendStats.ts.
 *
 * campaign_sends.status is one field that moves forward (sent -> delivered
 * -> opened -> clicked, or into a terminal bounced/complained/unsubscribed),
 * so counting rows by status gives exclusive buckets: an opened email has
 * left "delivered". Here each send counts in every stage it reached, from
 * its email_events rows (one per webhook event) and from its status, which
 * covers sends from before the event log:
 *
 * - clicked: a click event, or status clicked.
 * - opened: an open event, or status opened, or clicked (a click means it was read).
 * - delivered: a delivered event, or status delivered, or opened, complained
 *   or unsubscribed (those need the email to have arrived).
 * - bounced: status bounced. The event log stores a permanent failure as
 *   "failed", the same as a temporary one, so only the status can tell.
 * - complained, unsubscribed: the event, or the status.
 * - failed: status failed (not accepted, or a temporary failure never delivered after).
 * - sent: every send less the failed ones.
 */

export type SendRow = { id: number; status: string };
export type SendEventRow = { sendId: number | null; event: string };

export type SendStats = {
  sent: number;
  delivered: number;
  opened: number;
  clicked: number;
  bounced: number;
  complained: number;
  unsubscribed: number;
  failed: number;
};

export const EMPTY_SEND_STATS: SendStats = { sent: 0, delivered: 0, opened: 0, clicked: 0, bounced: 0, complained: 0, unsubscribed: 0, failed: 0 };

export function sendStats(sends: SendRow[], events: SendEventRow[]): SendStats {
  const seen = new Map<number, Set<string>>();
  for (const s of sends) seen.set(s.id, new Set([s.status]));
  for (const e of events) {
    if (e.sendId == null) continue;
    seen.get(e.sendId)?.add(e.event);
  }

  const out: SendStats = { ...EMPTY_SEND_STATS };
  for (const s of sends) {
    const has = seen.get(s.id) as Set<string>;
    // The status, not the event log, says bounced or failed (see above).
    const bounced = s.status === "bounced";
    const failed = s.status === "failed";
    const clicked = has.has("clicked");
    const opened = clicked || has.has("opened");
    const complained = has.has("complained");
    const unsubscribed = has.has("unsubscribed");
    const delivered = opened || complained || unsubscribed || has.has("delivered");

    if (!failed) out.sent++;
    if (failed) out.failed++;
    if (bounced) out.bounced++;
    if (delivered) out.delivered++;
    if (opened) out.opened++;
    if (clicked) out.clicked++;
    if (complained) out.complained++;
    if (unsubscribed) out.unsubscribed++;
  }
  return out;
}

/** Add stats from several email campaigns. */
export function addSendStats(a: SendStats, b: SendStats): SendStats {
  const out = { ...a };
  for (const k of Object.keys(out) as (keyof SendStats)[]) out[k] += b[k];
  return out;
}

/** opened / delivered * 100; null when nothing was delivered. */
export function openRatePct(s: SendStats): number | null {
  return s.delivered > 0 ? (s.opened / s.delivered) * 100 : null;
}

/** clicked / delivered * 100; null when nothing was delivered. */
export function clickRatePct(s: SendStats): number | null {
  return s.delivered > 0 ? (s.clicked / s.delivered) * 100 : null;
}
