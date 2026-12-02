import "server-only";

import type Database from "better-sqlite3";

import { controlSqlite } from "@/lib/db/control";
import { computeBackoffMs } from "./queueModel";

export type JobStatus = "pending" | "running" | "completed" | "dead_letter";

export interface DurableJob {
  id: number;
  tenantId: number | null;
  kind: string;
  payload: Record<string, unknown>;
  status: JobStatus;
  attempts: number;
  maxAttempts: number;
  runAfter: number;
  leaseOwner: string | null;
  leaseUntil: number | null;
  dedupeKey: string | null;
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
}

const bootedDbs = new WeakSet<Database.Database>();

/** Idempotently bootstrap `background_jobs` table on the given SQLite handle. */
export function ensureJobQueueTable(sqlite: Database.Database = controlSqlite): void {
  if (bootedDbs.has(sqlite)) return;
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS background_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER,
      kind TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 5,
      run_after INTEGER NOT NULL,
      lease_owner TEXT,
      lease_until INTEGER,
      dedupe_key TEXT,
      last_error TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_bg_jobs_due ON background_jobs(status, run_after);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_bg_jobs_dedupe_active
      ON background_jobs(dedupe_key)
      WHERE dedupe_key IS NOT NULL AND status IN ('pending', 'running');
  `);
  bootedDbs.add(sqlite);
}

function mapRow(r: Record<string, unknown>): DurableJob {
  let payload: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(String(r.payload_json ?? "{}"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      payload = parsed as Record<string, unknown>;
    }
  } catch {
    payload = {};
  }
  return {
    id: Number(r.id),
    tenantId: r.tenant_id == null ? null : Number(r.tenant_id),
    kind: String(r.kind),
    payload,
    status: r.status as JobStatus,
    attempts: Number(r.attempts),
    maxAttempts: Number(r.max_attempts),
    runAfter: Number(r.run_after),
    leaseOwner: (r.lease_owner as string | null) ?? null,
    leaseUntil: r.lease_until == null ? null : Number(r.lease_until),
    dedupeKey: (r.dedupe_key as string | null) ?? null,
    lastError: (r.last_error as string | null) ?? null,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

/**
 * Enqueue a durable background job. When `dedupeKey` matches an already pending
 * or running job, returns that existing job id instead of inserting a duplicate.
 */
export function enqueueJob(
  opts: {
    tenantId?: number | null;
    kind: string;
    payload?: Record<string, unknown>;
    runAfter?: number;
    maxAttempts?: number;
    dedupeKey?: string | null;
  },
  sqlite: Database.Database = controlSqlite,
  nowMs = Date.now(),
): { id: number; deduplicated: boolean } {
  ensureJobQueueTable(sqlite);
  const runAfter = opts.runAfter ?? nowMs;
  const maxAttempts = Math.max(1, Math.min(20, opts.maxAttempts ?? 5));
  const dedupeKey = opts.dedupeKey?.trim() || null;

  if (dedupeKey) {
    const existing = sqlite
      .prepare(
        "SELECT id FROM background_jobs WHERE dedupe_key = ? AND status IN ('pending', 'running') LIMIT 1",
      )
      .get(dedupeKey) as { id: number } | undefined;
    if (existing) return { id: existing.id, deduplicated: true };
  }

  const info = sqlite
    .prepare(
      `INSERT INTO background_jobs
        (tenant_id, kind, payload_json, status, attempts, max_attempts, run_after, dedupe_key, created_at, updated_at)
       VALUES (?, ?, ?, 'pending', 0, ?, ?, ?, ?, ?)`,
    )
    .run(
      opts.tenantId ?? null,
      opts.kind,
      JSON.stringify(opts.payload ?? {}),
      maxAttempts,
      runAfter,
      dedupeKey,
      nowMs,
      nowMs,
    );

  return { id: Number(info.lastInsertRowid), deduplicated: false };
}

/**
 * Atomically claim up to `limit` due pending jobs OR running jobs whose lease
 * has expired (crash/restart recovery).
 */
export function claimDueJobs(
  opts: {
    workerId: string;
    limit?: number;
    leaseMs?: number;
    kinds?: string[];
  },
  sqlite: Database.Database = controlSqlite,
  nowMs = Date.now(),
): DurableJob[] {
  ensureJobQueueTable(sqlite);
  const limit = Math.max(1, Math.min(100, opts.limit ?? 10));
  const leaseUntil = nowMs + Math.max(5_000, opts.leaseMs ?? 120_000);

  const tx = sqlite.transaction((): DurableJob[] => {
    const kindClause =
      opts.kinds && opts.kinds.length > 0
        ? `AND kind IN (${opts.kinds.map(() => "?").join(",")})`
        : "";
    const params: unknown[] = [nowMs, nowMs, ...(opts.kinds ?? []), limit];

    const candidates = sqlite
      .prepare(
        `SELECT * FROM background_jobs
         WHERE (
           (status = 'pending' AND run_after <= ?)
           OR (status = 'running' AND lease_until IS NOT NULL AND lease_until <= ?)
         )
         ${kindClause}
         ORDER BY run_after ASC, id ASC
         LIMIT ?`,
      )
      .all(...params) as Record<string, unknown>[];

    const claimed: DurableJob[] = [];
    const update = sqlite.prepare(
      `UPDATE background_jobs
       SET status = 'running', attempts = attempts + 1, lease_owner = ?, lease_until = ?, updated_at = ?
       WHERE id = ?`,
    );

    for (const row of candidates) {
      update.run(opts.workerId, leaseUntil, nowMs, row.id);
      claimed.push(
        mapRow({
          ...row,
          status: "running",
          attempts: Number(row.attempts) + 1,
          lease_owner: opts.workerId,
          lease_until: leaseUntil,
          updated_at: nowMs,
        }),
      );
    }
    return claimed;
  });

  return tx();
}

export function completeJob(
  jobId: number,
  sqlite: Database.Database = controlSqlite,
  nowMs = Date.now(),
): void {
  ensureJobQueueTable(sqlite);
  sqlite
    .prepare(
      `UPDATE background_jobs
       SET status = 'completed', lease_owner = NULL, lease_until = NULL, updated_at = ?
       WHERE id = ?`,
    )
    .run(nowMs, jobId);
}

/**
 * Record a job execution failure. Re-queues with exponential backoff until
 * `attempts >= max_attempts`, then transitions to `dead_letter`.
 */
export function failJob(
  jobId: number,
  errorMessage: string,
  sqlite: Database.Database = controlSqlite,
  nowMs = Date.now(),
): { status: "pending" | "dead_letter"; nextRunAfter: number | null } {
  ensureJobQueueTable(sqlite);
  const row = sqlite
    .prepare("SELECT attempts, max_attempts FROM background_jobs WHERE id = ?")
    .get(jobId) as { attempts: number; max_attempts: number } | undefined;
  if (!row) return { status: "dead_letter", nextRunAfter: null };

  const cleanErr = String(errorMessage || "Job failed").slice(0, 1000);
  if (row.attempts >= row.max_attempts) {
    sqlite
      .prepare(
        `UPDATE background_jobs
         SET status = 'dead_letter', lease_owner = NULL, lease_until = NULL, last_error = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(cleanErr, nowMs, jobId);
    return { status: "dead_letter", nextRunAfter: null };
  }

  const nextRunAfter = nowMs + computeBackoffMs(row.attempts);
  sqlite
    .prepare(
      `UPDATE background_jobs
       SET status = 'pending', run_after = ?, lease_owner = NULL, lease_until = NULL, last_error = ?, updated_at = ?
       WHERE id = ?`,
    )
    .run(nextRunAfter, cleanErr, nowMs, jobId);
  return { status: "pending", nextRunAfter };
}
