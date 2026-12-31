// Run: npm test -- src/lib/email/autoSync.test.ts
import assert from "node:assert/strict";
import { _resetAutoEmailSyncState, syncEmailInboxIfStale, type AutoSyncDeps } from "./autoSync";

(async () => {
  const BASE = Date.UTC(2026, 11, 31, 19, 0, 0);

  // 1. No Gmail or IMAP connected -> fast no-op
  _resetAutoEmailSyncState();
  let calls = 0;
  const noneDeps: AutoSyncDeps = {
    getGmail: () => null,
    getImap: () => null,
    syncGmail: async () => { calls++; return { ok: true, synced: 1 }; },
    syncImap: async () => { calls++; return { ok: true, synced: 1 }; },
  };
  const r0 = await syncEmailInboxIfStale(1, { nowMs: BASE, deps: noneDeps });
  assert.equal(r0.skipped, true);
  assert.equal(calls, 0);

  // 2. Stale IMAP connection syncs automatically, then skips within minGapMs
  _resetAutoEmailSyncState();
  let imapCalls = 0;
  let lastImapSync: number | null = BASE - 5 * 60_000;
  const imapDeps: AutoSyncDeps = {
    getGmail: () => null,
    getImap: () => ({ lastSyncAt: lastImapSync }),
    syncGmail: async () => ({ ok: true, synced: 0 }),
    syncImap: async () => {
      imapCalls++;
      lastImapSync = BASE;
      return { ok: true, synced: 3 };
    },
  };
  const r1 = await syncEmailInboxIfStale(2, { nowMs: BASE, minGapMs: 3 * 60_000, deps: imapDeps });
  assert.equal(r1.ok, true);
  assert.equal(r1.synced, 3);
  assert.equal(imapCalls, 1);

  const r2 = await syncEmailInboxIfStale(2, { nowMs: BASE + 60_000, minGapMs: 3 * 60_000, deps: imapDeps });
  assert.equal(r2.skipped, true);
  assert.equal(imapCalls, 1);

  const r3 = await syncEmailInboxIfStale(2, { nowMs: BASE + 4 * 60_000, minGapMs: 3 * 60_000, deps: imapDeps });
  assert.equal(r3.synced, 3);
  assert.equal(imapCalls, 2);

  // 3. Stale Gmail connection syncs and deduplicates overlapping calls
  _resetAutoEmailSyncState();
  let gmailCalls = 0;
  const gmailDeps: AutoSyncDeps = {
    getGmail: () => ({ lastSyncAt: null }),
    getImap: () => null,
    syncGmail: async () => {
      gmailCalls++;
      await new Promise((r) => setTimeout(r, 40));
      return { ok: true, synced: 5 };
    },
    syncImap: async () => ({ ok: true, synced: 0 }),
  };
  const [g1, g2] = await Promise.all([
    syncEmailInboxIfStale(3, { nowMs: BASE, deps: gmailDeps }),
    syncEmailInboxIfStale(3, { nowMs: BASE, deps: gmailDeps }),
  ]);
  assert.equal(gmailCalls, 1, "overlapping syncs share one in-flight request");
  assert.equal(g1.synced, 5);
  assert.equal(g2.synced, 5);

  // 4. Failed attempt still respects cooldown so a broken server isn't hammered
  _resetAutoEmailSyncState();
  let failCalls = 0;
  const failDeps: AutoSyncDeps = {
    getGmail: () => null,
    getImap: () => ({ lastSyncAt: null }),
    syncGmail: async () => ({ ok: true, synced: 0 }),
    syncImap: async () => {
      failCalls++;
      return { ok: false, error: "Connection refused" };
    },
  };
  const f1 = await syncEmailInboxIfStale(4, { nowMs: BASE, minGapMs: 3 * 60_000, deps: failDeps });
  assert.equal(f1.ok, false);
  const f2 = await syncEmailInboxIfStale(4, { nowMs: BASE + 30_000, minGapMs: 3 * 60_000, deps: failDeps });
  assert.equal(f2.skipped, true);
  assert.equal(failCalls, 1);

  console.log("autoSync.test.ts: all checks passed");
})();
