import "server-only";

import { getGmailConnection, syncGmailInbox } from "@/lib/gmail";
import { shouldSyncNow } from "@/lib/gmailSync";
import { getImapConnection, syncImapInbox } from "@/lib/imapEmail";

/**
 * Automatic background email sync for both Gmail and IMAP connections.
 *
 * Keeps every connected mailbox up to date without manual intervention:
 * - Called every minute by the dispatch ticker (throttled to ~3 min per tenant)
 * - Called on `/communication` page open (throttled to ~2 min, short timeout)
 *
 * Guards against overlapping connections per tenant (`inFlight`) and backs off
 * on failed attempts (`lastAttempt`) so an offline mail server can never stall
 * the ticker or hammer a provider.
 */

export const AUTO_EMAIL_SYNC_GAP_MS = 3 * 60 * 1000; // 3 minutes
export const INBOX_OPEN_SYNC_GAP_MS = 2 * 60 * 1000; // 2 minutes

const gEmailSync = globalThis as unknown as {
  __adonisEmailSyncInFlight?: Map<number, Promise<{ ok: boolean; synced: number; skipped?: boolean }>>;
  __adonisEmailSyncLastAttempt?: Map<number, number>;
};
const inFlight =
  gEmailSync.__adonisEmailSyncInFlight ??
  (gEmailSync.__adonisEmailSyncInFlight = new Map<number, Promise<{ ok: boolean; synced: number; skipped?: boolean }>>());
const lastAttempt =
  gEmailSync.__adonisEmailSyncLastAttempt ??
  (gEmailSync.__adonisEmailSyncLastAttempt = new Map<number, number>());

export interface AutoSyncDeps {
  getGmail: (tenantId: number) => { lastSyncAt: number | null } | null;
  getImap: (tenantId: number) => { lastSyncAt: number | null } | null;
  syncGmail: (tenantId: number, opts?: { days?: number; max?: number }) => Promise<{ ok: true; synced: number } | { ok: false; error: string }>;
  syncImap: (tenantId: number, opts?: { days?: number; max?: number }) => Promise<{ ok: true; synced: number } | { ok: false; error: string }>;
}

const defaultDeps: AutoSyncDeps = {
  getGmail: getGmailConnection,
  getImap: getImapConnection,
  syncGmail: syncGmailInbox,
  syncImap: syncImapInbox,
};

/** Reset in-memory guards (tests only). */
export function _resetAutoEmailSyncState(): void {
  inFlight.clear();
  lastAttempt.clear();
}

export async function syncEmailInboxIfStale(
  tenantId: number,
  opts: {
    minGapMs?: number;
    timeoutMs?: number;
    days?: number;
    max?: number;
    nowMs?: number;
    deps?: AutoSyncDeps;
  } = {},
): Promise<{ ok: boolean; synced: number; skipped?: boolean }> {
  const deps = opts.deps ?? defaultDeps;
  const minGapMs = opts.minGapMs ?? AUTO_EMAIL_SYNC_GAP_MS;
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const days = opts.days ?? 7;
  const max = opts.max ?? 25;
  const nowMs = opts.nowMs ?? Date.now();

  const existing = inFlight.get(tenantId);
  if (existing) {
    return await Promise.race([
      existing,
      new Promise<{ ok: boolean; synced: number; skipped: boolean }>((resolve) =>
        setTimeout(() => resolve({ ok: true, synced: 0, skipped: true }), timeoutMs),
      ),
    ]);
  }

  const gmail = deps.getGmail(tenantId);
  const imap = gmail ? null : deps.getImap(tenantId);
  const conn = gmail ?? imap;
  if (!conn) return { ok: true, synced: 0, skipped: true };

  // Respect both DB lastSyncAt (across restarts) and in-memory lastAttempt (on errors).
  const lastDbMs = conn.lastSyncAt ?? null;
  const lastTryMs = lastAttempt.get(tenantId) ?? null;
  const effectiveLastMs =
    lastDbMs != null && lastTryMs != null
      ? Math.max(lastDbMs, lastTryMs)
      : lastDbMs ?? lastTryMs;

  if (!shouldSyncNow(effectiveLastMs, nowMs, minGapMs)) {
    return { ok: true, synced: 0, skipped: true };
  }

  lastAttempt.set(tenantId, nowMs);

  const task = (async () => {
    try {
      const res = gmail
        ? await deps.syncGmail(tenantId, { days, max })
        : await deps.syncImap(tenantId, { days, max });
      if (!res.ok) {
        console.error(`[email-auto-sync] tenant ${tenantId} failed: ${res.error}`);
        return { ok: false, synced: 0 };
      }
      return { ok: true, synced: res.synced };
    } catch (err) {
      console.error(`[email-auto-sync] tenant ${tenantId} threw:`, err);
      return { ok: false, synced: 0 };
    } finally {
      inFlight.delete(tenantId);
    }
  })();

  inFlight.set(tenantId, task);

  return await Promise.race([
    task,
    new Promise<{ ok: boolean; synced: number; skipped: boolean }>((resolve) =>
      setTimeout(() => resolve({ ok: true, synced: 0, skipped: true }), timeoutMs),
    ),
  ]);
}
