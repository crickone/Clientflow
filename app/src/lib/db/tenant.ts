import "server-only";

import Database from "better-sqlite3";
import type { Database as BetterSqlite3 } from "better-sqlite3";
import {
  drizzle,
  type BetterSQLite3Database,
} from "drizzle-orm/better-sqlite3";
import { and, eq } from "drizzle-orm";
import { cache } from "react";
import { cookies, headers, type UnsafeUnwrappedCookies, type UnsafeUnwrappedHeaders } from "next/headers";
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import path from "node:path";

import * as schema from "./schema";
import { runMigrations, TENANT_MIGRATIONS } from "./migrations";
import { healReceipts } from "@/lib/receipts/backfill";
import { RECORDER_START_SQL } from "@/lib/recorders/started";
import { CLIENT_SESSION_COOKIE, controlDb, controlSqlite, SESSION_COOKIE } from "./control";
import { tokenKey } from "@/lib/security/tokenKey";

/**
 * Per-tenant database plane. Each business has its own SQLite file holding all
 * business data (everything except users/auth_sessions, which live in the
 * control plane). The current tenant is resolved per request from the session
 * cookie; background jobs and provisioning resolve a tenant explicitly.
 */

export type TenantDb = BetterSQLite3Database<typeof schema>;

interface TenantConn {
  sqlite: BetterSqlite3;
  db: TenantDb;
}

const DATA_DIR = path.join(process.cwd(), "data");

// Process-level connection cache, keyed by db_file, anchored on globalThis so
// Next.js RSC and Route Handler chunks share one SQLite handle per tenant.
const gTenant = globalThis as unknown as {
  __adonisTenantConnCache?: Map<string, TenantConn>;
  __adonisTenantContext?: AsyncLocalStorage<number>;
  __adonisTenantFileById?: Map<number, { dbFile: string; at: number }>;
};
const connCache =
  gTenant.__adonisTenantConnCache ??
  (gTenant.__adonisTenantConnCache = new Map<string, TenantConn>());
const tenantFileById =
  gTenant.__adonisTenantFileById ??
  (gTenant.__adonisTenantFileById = new Map<number, { dbFile: string; at: number }>());
const TENANT_FILE_TTL_MS = 30_000;

// LRU cap on connCache (Batch 6a — improvement-plan-2026-08.md Theme E5).
// Unbounded growth was fine at today's scale (2 tenants) but not forever —
// every provisioned tenant left a native better-sqlite3 handle open for the
// life of the process. 50 is comfortably above any current/near-term tenant
// count, so this is inert today; it only bounds growth for later.
const MAX_CACHED_CONNS = 50;

/**
 * Pure LRU-eviction decision: given cache keys in LEAST → MOST-recently-used
 * order (connCache's iteration order — see its comment above) and the cap,
 * return the one key to evict, or null if at/under the cap. Kept free of the
 * Map/connection objects themselves so it's trivially unit-testable
 * (tenant.test.ts) independent of real better-sqlite3 handles. Only ever
 * needs to return a single key: openTenantDb calls this right after adding
 * AT MOST one new entry, so size can never exceed cap+1 at the call site.
 */
export function pickLruEviction(keysLruToMru: readonly string[], cap: number): string | null {
  if (keysLruToMru.length <= cap) return null;
  return keysLruToMru[0] ?? null;
}

// Explicit tenant binding for detached background jobs. A fire-and-forget job
// spawned from a request loses the request's cookie context by the time its
// async work runs, so the request-scoped `db` proxy would fall back to the
// DEFAULT tenant — silently writing one clinic's data into another's DB. Wrap
// such a job in `runWithTenant(tenantId, …)` (capturing the id while still in
// the request) and every `db` access inside it — and everything it calls —
// resolves to that tenant instead.
const tenantContext =
  gTenant.__adonisTenantContext ??
  (gTenant.__adonisTenantContext = new AsyncLocalStorage<number>());

/** Bind a callback (typically a detached job) to an explicit tenant. */
export function runWithTenant<T>(tenantId: number, fn: () => T): T {
  return tenantContext.run(tenantId, fn);
}

/**
 * The tenant id bound by runWithTenant, or null outside one. Read straight
 * from the context (never memoised), so a caller that runs inside a bound job
 * cannot pick up a cached request-scope answer from before the binding.
 */
export function boundTenantId(): number | null {
  return tenantContext.getStore() ?? null;
}

/**
 * Resolve a tenant's `db_file` (as stored in the registry) to an absolute path.
 * Renova's file is `clinic.db` at the data root; provisioned tenants use
 * `tenants/<slug>/<slug>.db`. Absolute paths are honoured as-is.
 */
function resolveDbPath(dbFile: string): string {
  return path.isAbsolute(dbFile) ? dbFile : path.join(DATA_DIR, dbFile);
}

/** Open (or reuse) a tenant connection by its registry `db_file`. */
export function openTenantDb(dbFile: string): TenantConn {
  const existing = connCache.get(dbFile);
  if (existing) {
    // Only churn Map order when we have multiple cached handles and this one isn't already MRU.
    if (connCache.size > 1) {
      connCache.delete(dbFile);
      connCache.set(dbFile, existing);
    }
    return existing;
  }

  const fullPath = resolveDbPath(dbFile);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  const sqlite = new Database(fullPath);
  // busy_timeout already exceeds the brief's suggested 5000ms floor (Batch 6a,
  // improvement-plan-2026-08.md Theme E5) — 15000 is MORE forgiving under
  // write contention, so it's left as-is rather than lowered (mirrors
  // control.ts's rawControl()).
  sqlite.pragma("busy_timeout = 15000");
  // WAL auto-checkpoint threshold in pages — SQLite's own default, set
  // explicitly (see control.ts's rawControl() for the full rationale: this
  // recycles WAL contents at the threshold but doesn't shrink the *-wal file
  // on disk; checkpointAllOpenConnections below does that, daily).
  sqlite.pragma("wal_autocheckpoint = 1000");
  // Skip the WAL mode-change during `next build` (see control.ts): parallel
  // page-data workers contend on the exclusive journal_mode switch → SQLITE_BUSY.
  if (process.env.NEXT_PHASE !== "phase-production-build") {
    sqlite.pragma("journal_mode = WAL");
  }
  sqlite.pragma("synchronous = NORMAL");
  sqlite.pragma("temp_store = MEMORY");
  sqlite.pragma("cache_size = -32000");
  sqlite.pragma("mmap_size = 268435456");
  sqlite.pragma("foreign_keys = ON");
  try {
    ensureTenantTables(sqlite);
    // Batch 6b (improvement-plan-2026-08.md Theme E1): versioned migrations for
    // schema EVOLUTION (non-additive changes), run after the additive
    // bootstrap above. See migrations/index.ts for the division of labour.
    runMigrations(sqlite, TENANT_MIGRATIONS);
    // Receipts: number any receipt-worthy row still without one (a backfill
    // that failed, a payment written by a path with no receipt hook). Never
    // throws; skips rows that have a receipt (lib/receipts/backfill.ts).
    healReceipts(sqlite);
  } catch (err) {
    // Nothing is cached on failure, so the next open retries the bootstrap;
    // close this handle so a retry does not leak one per attempt.
    try {
      sqlite.close();
    } catch {
      /* already failing; the original error is the one that matters */
    }
    throw err;
  }
  const conn: TenantConn = { sqlite, db: drizzle(sqlite, { schema }) };
  connCache.set(dbFile, conn);

  // LRU eviction (Batch 6a, Theme E5): better-sqlite3 is fully synchronous,
  // so a handle is never "in use" across an `await` — nothing else can run
  // between this open completing and the eviction below, so closing the
  // least-recently-used handle here can never race a query in flight on it.
  // The connection just inserted above is structurally exempt: `.set()` on a
  // brand-new key always lands at the END of iteration order (most-recently-
  // used), so pickLruEviction's index-0 pick can never select it.
  const evictKey = pickLruEviction([...connCache.keys()], MAX_CACHED_CONNS);
  if (evictKey) {
    const evicted = connCache.get(evictKey);
    connCache.delete(evictKey);
    try {
      evicted?.sqlite.close();
    } catch (err) {
      console.error(`[db] LRU eviction: closing connection for ${evictKey} failed:`, err);
    }
  }

  return conn;
}

/**
 * Evict + close ONE tenant's cached connection by its registry `db_file` (the
 * same key openTenantDb() uses), if one is currently cached. Used by
 * offboardTenant (billing/engine.ts) before it deletes that tenant's live DB
 * file — a still-open better-sqlite3 handle can keep the file locked, or
 * silently recreate empty `-wal`/`-shm` siblings on its next access, either of
 * which would undermine "the live DB is gone". A no-op (never throws) when the
 * connection was never opened / already evicted — mirrors the LRU eviction's
 * own try/catch-and-log-only close() above.
 */
export function closeTenantConn(dbFile: string): void {
  for (const [tid, entry] of tenantFileById) {
    if (entry.dbFile === dbFile) tenantFileById.delete(tid);
  }
  const existing = connCache.get(dbFile);
  if (!existing) return;
  connCache.delete(dbFile);
  try {
    existing.sqlite.close();
  } catch (err) {
    console.error(`[db] closeTenantConn: closing connection for ${dbFile} failed:`, err);
  }
}

/**
 * Best-effort `PRAGMA wal_checkpoint(TRUNCATE)` over the control connection +
 * every currently-cached tenant connection (Batch 6a — improvement-plan-
 * 2026-08.md Theme E5). Auto-checkpointing (wal_autocheckpoint, set on every
 * open above / in control.ts) recycles the WAL's CONTENTS at the page
 * threshold but does NOT shrink the `*-wal` file back down on disk — that's
 * what this explicit TRUNCATE pass is for (control.db-wal was observed
 * growing to ~4MB on a long-lived writer). Call this once/day from the
 * in-process daily scheduler tick — NEVER from a request path, since a
 * checkpoint briefly blocks writers on that connection. Per-connection
 * try/catch: one busy/wedged connection must not skip the rest.
 */
export function checkpointAllOpenConnections(): { ok: string[]; failed: string[] } {
  const ok: string[] = [];
  const failed: string[] = [];
  const attempt = (label: string, sqlite: BetterSqlite3) => {
    try {
      sqlite.pragma("wal_checkpoint(TRUNCATE)");
      ok.push(label);
    } catch (err) {
      failed.push(label);
      console.error(`[db] wal_checkpoint(TRUNCATE) failed for ${label}:`, err);
    }
  };
  attempt("control", controlSqlite);
  for (const [dbFile, conn] of connCache) attempt(dbFile, conn.sqlite);
  return { ok, failed };
}

/** Explicit tenant resolution by slug (jobs, provisioning, fallback). */
export function getTenantBySlug(slug: string) {
  return controlDb
    .select()
    .from(schema.tenants)
    .where(eq(schema.tenants.slug, slug))
    .get();
}

/** Explicit tenant resolution by id. */
export function getTenantById(id: number) {
  return controlDb
    .select()
    .from(schema.tenants)
    .where(eq(schema.tenants.id, id))
    .get();
}

export function getTenantDbBySlug(slug: string): TenantDb {
  const tenant = getTenantBySlug(slug);
  if (!tenant) throw new Error(`[tenant] unknown tenant slug: ${slug}`);
  return openTenantDb(tenant.dbFile).db;
}

export function getTenantDbById(id: number): TenantDb {
  const cached = tenantFileById.get(id);
  const now = Date.now();
  if (cached && now - cached.at < TENANT_FILE_TTL_MS) {
    return openTenantDb(cached.dbFile).db;
  }
  const tenant = getTenantById(id);
  if (!tenant) {
    tenantFileById.delete(id);
    throw new Error(`[tenant] unknown tenant id: ${id}`);
  }
  tenantFileById.set(id, { dbFile: tenant.dbFile, at: now });
  return openTenantDb(tenant.dbFile).db;
}

/**
 * Thrown when the request-scoped `db` proxy is touched with no resolvable
 * tenant. This is the FAIL-CLOSED replacement for the old default-tenant
 * fallback, which silently pointed unresolved requests at the original
 * (renova) tenant's live DB — any handler that forgot its auth guard exposed
 * one business's data to another. Now such a request throws instead.
 */
export class TenantResolutionError extends Error {
  constructor(message = "[tenant] no tenant resolved for this request") {
    super(message);
    this.name = "TenantResolutionError";
  }
}

/**
 * Resolve + AUTHORIZE the active tenant for a coach session: auto-resolves a
 * session that never picked a tenant when the user has exactly one active
 * membership (0 or >1 → null), then validates a LIVE membership in the target
 * tenant (revoked access → null, even if session.active_tenant_id still points
 * there). The single shared implementation behind BOTH getCurrentMembership
 * (lib/auth) and the db-proxy resolution below — previously duplicated, and
 * any drift between the two meant requireUser() could pass as tenant B while
 * the proxy resolved a different tenant.
 */
export function resolveSessionTenant(
  userId: number,
  activeTenantId: number | null,
): { tenantId: number; role: "admin" | "staff" } | null {
  let tid = activeTenantId;
  if (tid == null) {
    const ms = controlDb
      .select({ tenantId: schema.memberships.tenantId })
      .from(schema.memberships)
      .where(
        and(
          eq(schema.memberships.userId, userId),
          eq(schema.memberships.isActive, true),
        ),
      )
      .all();
    if (ms.length !== 1) return null;
    tid = ms[0].tenantId;
  }
  const m = controlDb
    .select({ role: schema.memberships.role })
    .from(schema.memberships)
    .where(
      and(
        eq(schema.memberships.userId, userId),
        eq(schema.memberships.tenantId, tid),
        eq(schema.memberships.isActive, true),
      ),
    )
    .get();
  if (!m) return null;
  return { tenantId: tid, role: m.role };
}

/**
 * True when a request targets the member-facing mobile app (`/app`, `/app/*`,
 * `/api/app/*`, `/api/client-auth/*`). On these routes the client session
 * cookie MUST win over any staff `clientflow_session` cookie in the same
 * browser — otherwise a coach signed into another tenant who opens `/app/login`
 * or `/app` to test a member gets routed to the coach's tenant DB instead of
 * the member's.
 */
export function isClientAppPathname(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return (
    pathname === "/app" ||
    pathname.startsWith("/app/") ||
    pathname.startsWith("/api/app/") ||
    pathname.startsWith("/api/client-auth/")
  );
}

function readRequestPathname(): string | null {
  try {
    return (/* @next-codemod-ignore sync request access still works in Next 15 (dev warning only); making this helper and its callers async is a separate migration */
    headers() as unknown as UnsafeUnwrappedHeaders).get("x-pathname");
  } catch {
    return null;
  }
}

function resolveClientSessionTenant(clientToken: string | undefined): schema.Tenant | null {
  if (!clientToken) return null;
  const cs = controlDb
    .select({ tenantId: schema.clientSessions.tenantId, expiresAt: schema.clientSessions.expiresAt })
    .from(schema.clientSessions)
    .where(eq(schema.clientSessions.id, tokenKey(clientToken)))
    .get();
  if (cs && cs.expiresAt.getTime() > Date.now()) {
    const t = getTenantById(cs.tenantId);
    if (t && t.isActive) return t;
  }
  return null;
}

/**
 * The current request's tenant, or NULL when none is resolvable — never a
 * default. Resolution order: runWithTenant context -> on member-app routes
 * (`/app*`, `/api/app/*`) ONLY the client-app session cookie -> on staff
 * routes, coach session (with live membership + tenant.isActive validation)
 * then client-app session (with tenant.isActive validation). Chrome that
 * legitimately renders without a tenant (login, select-account, invite pages)
 * uses this and branches on null; data paths use getCurrentTenant() below,
 * which throws instead.
 */
export const resolveCurrentTenant = cache((): schema.Tenant | null => {
  // A detached job bound via runWithTenant wins over cookie resolution.
  const ctxTenantId = tenantContext.getStore();
  if (ctxTenantId != null) {
    const t = getTenantById(ctxTenantId);
    if (t) return t;
    throw new Error(`[tenant] runWithTenant: unknown tenant id ${ctxTenantId}`);
  }

  let cookieStore: UnsafeUnwrappedCookies;
  try {
    cookieStore = (/* @next-codemod-ignore sync request access still works in Next 15 (dev warning only); making this helper and its callers async is a separate migration */
    cookies() as unknown as UnsafeUnwrappedCookies);
  } catch {
    // cookies() throws only outside a request scope — a detached background job.
    // Had it bound a tenant via runWithTenant we'd have returned above, so
    // reaching here means a job used the request-scoped `db` proxy with no
    // tenant context. Fail loud rather than silently writing to another
    // tenant's DB. `next build` static generation also runs outside a request —
    // let it resolve to null (getCurrentTenant substitutes a build-only stub).
    if (process.env.NEXT_PHASE !== "phase-production-build") {
      throw new Error(
        "[tenant] the request-scoped `db` was accessed outside a request " +
          "without a tenant context. A background job must run inside " +
          "runWithTenant(tenantId, …) or use getTenantDbById(id).",
      );
    }
    return null;
  }

  const pathname = readRequestPathname();
  if (isClientAppPathname(pathname)) {
    return resolveClientSessionTenant(cookieStore.get(CLIENT_SESSION_COOKIE)?.value);
  }

  const token = cookieStore.get(SESSION_COOKIE)?.value;
  if (token) {
    const row = controlDb
      .select({
        activeTenantId: schema.authSessions.activeTenantId,
        userId: schema.authSessions.userId,
        expiresAt: schema.authSessions.expiresAt,
      })
      .from(schema.authSessions)
      .where(eq(schema.authSessions.id, tokenKey(token)))
      .get();
    if (row && row.expiresAt.getTime() > Date.now()) {
      const resolved = resolveSessionTenant(row.userId, row.activeTenantId);
      if (resolved) {
        const t = getTenantById(resolved.tenantId);
        // Deactivated tenant fails closed here too — matching
        // getCurrentMembership, which already refused it for authorization.
        if (t && t.isActive) return t;
      }
    }
  }

  // Client mobile app fallback when pathname header wasn't populated (e.g. direct call).
  return resolveClientSessionTenant(cookieStore.get(CLIENT_SESSION_COOKIE)?.value);
});

/**
 * The current request's tenant — THROWS (TenantResolutionError) when none is
 * resolvable. There is deliberately no default-tenant fallback: an unresolved
 * or forged session must never be routed to a real tenant's data. Public
 * server-to-server entry points (webhooks, cron, public sites, unsubscribe)
 * never rely on this — they bind their tenant explicitly via
 * runWithTenant/getTenantDbById after their own verification.
 */
export const getCurrentTenant = cache(() => {
  const t = resolveCurrentTenant();
  if (t) return t;

  // `next build` static generation runs outside any request; give it an inert
  // stub so build-time module evaluation that touches `db` doesn't explode.
  // Never reachable at runtime (NEXT_PHASE is only set during the build).
  if (process.env.NEXT_PHASE === "phase-production-build") {
    return {
      id: 0,
      slug: "build-stub",
      name: "Default",
      dbFile: "clinic.db",
      isActive: true,
      createdAt: new Date(),
    };
  }

  throw new TenantResolutionError();
});

/** The current request's tenant DB (see getCurrentTenant). */
export function getCurrentTenantDb(): TenantDb {
  // A detached job binds its tenant explicitly (runWithTenant); resolve it
  // directly so background work never depends on request-scoped cookie state.
  const ctxTenantId = tenantContext.getStore();
  if (ctxTenantId != null) return getTenantDbById(ctxTenantId);
  return openTenantDb(getCurrentTenant().dbFile).db;
}

/**
 * Idempotently create the business tables on a tenant connection. This is the
 * business half of the legacy `index.ts` schema — users/auth_sessions are NOT
 * here (they live in control.db). Re-running on every open is cheap and
 * self-healing; the same pattern the single-tenant app always used.
 */
export function ensureTenantTables(sqlite: BetterSqlite3): void {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS clients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      first_name TEXT NOT NULL,
      last_name TEXT NOT NULL,
      email TEXT,
      phone TEXT NOT NULL,
      date_of_birth TEXT,
      address TEXT,
      medical_notes TEXT,
      emergency_contact_name TEXT,
      emergency_contact_phone TEXT,
      gdpr_consent INTEGER DEFAULT 0,
      gdpr_consent_date INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE TABLE IF NOT EXISTS calendar_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      description TEXT,
      date TEXT NOT NULL,
      start_time TEXT,
      end_time TEXT,
      all_day INTEGER NOT NULL DEFAULT 0,
      location TEXT,
      color TEXT,
      created_by_user_id INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_calendar_events_date ON calendar_events(date);

    CREATE TABLE IF NOT EXISTS client_emails (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      to_email TEXT NOT NULL,
      subject TEXT NOT NULL,
      body TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'sent',
      provider_id TEXT,
      error TEXT,
      sent_by_user_id INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_client_emails_client ON client_emails(client_id);

    CREATE TABLE IF NOT EXISTS email_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      gmail_message_id TEXT NOT NULL UNIQUE,
      gmail_thread_id TEXT,
      direction TEXT NOT NULL,
      from_email TEXT,
      from_name TEXT,
      to_email TEXT,
      subject TEXT,
      snippet TEXT,
      body_html TEXT,
      body_text TEXT,
      client_id INTEGER,
      internal_date INTEGER,
      is_read INTEGER NOT NULL DEFAULT 0,
      has_unsubscribe INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_email_messages_thread ON email_messages(gmail_thread_id);
    CREATE INDEX IF NOT EXISTS idx_email_messages_client ON email_messages(client_id);
    CREATE INDEX IF NOT EXISTS idx_email_messages_date ON email_messages(internal_date);
    CREATE INDEX IF NOT EXISTS idx_email_messages_dir_read ON email_messages(direction, is_read, internal_date DESC);
    CREATE INDEX IF NOT EXISTS idx_email_messages_dir_date ON email_messages(direction, internal_date DESC);

    CREATE TABLE IF NOT EXISTS therapies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      colour_hex TEXT NOT NULL,
      default_duration_minutes INTEGER NOT NULL,
      default_price_eur REAL NOT NULL,
      description TEXT,
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS resources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'equipment',
      concurrency INTEGER NOT NULL DEFAULT 1,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE TABLE IF NOT EXISTS therapy_resources (
      therapy_id INTEGER NOT NULL REFERENCES therapies(id) ON DELETE CASCADE,
      resource_id INTEGER NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
      units INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY (therapy_id, resource_id)
    );

    CREATE TABLE IF NOT EXISTS appointments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      date TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'scheduled',
      therapy_ids TEXT NOT NULL DEFAULT '[]',
      total_price_eur REAL NOT NULL DEFAULT 0,
      notes TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE TABLE IF NOT EXISTS packages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      therapy_id INTEGER NOT NULL REFERENCES therapies(id),
      package_name TEXT NOT NULL,
      total_sessions INTEGER NOT NULL,
      sessions_used INTEGER NOT NULL DEFAULT 0,
      price_paid_eur REAL NOT NULL,
      purchase_date TEXT NOT NULL,
      expiry_date TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      appointment_id INTEGER NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
      client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      therapy_id INTEGER NOT NULL REFERENCES therapies(id),
      date TEXT NOT NULL,
      duration_minutes INTEGER NOT NULL,
      therapist_notes TEXT,
      outcome_rating INTEGER,
      package_id INTEGER REFERENCES packages(id),
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE TABLE IF NOT EXISTS gift_vouchers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      purchaser_name TEXT NOT NULL,
      purchaser_email TEXT,
      recipient_name TEXT,
      therapy_id INTEGER REFERENCES therapies(id),
      value_eur REAL NOT NULL,
      balance_eur REAL NOT NULL DEFAULT 0,
      is_redeemed INTEGER NOT NULL DEFAULT 0,
      redeemed_by_client_id INTEGER REFERENCES clients(id),
      redeemed_at INTEGER,
      purchase_date TEXT NOT NULL,
      expiry_date TEXT NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      appointment_id INTEGER REFERENCES appointments(id),
      package_id INTEGER REFERENCES packages(id),
      voucher_id INTEGER REFERENCES gift_vouchers(id),
      amount_eur REAL NOT NULL,
      payment_method TEXT NOT NULL,
      notes TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS package_templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      therapy_id INTEGER NOT NULL REFERENCES therapies(id),
      total_sessions INTEGER NOT NULL,
      price_eur REAL NOT NULL,
      validity_months INTEGER NOT NULL DEFAULT 12,
      notes TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE TABLE IF NOT EXISTS block_outs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL,
      date TEXT,
      end_date TEXT,
      day_of_week INTEGER,
      days_of_week TEXT,
      therapy_ids TEXT,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      reason TEXT NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE TABLE IF NOT EXISTS class_schedules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT,
      category TEXT,
      color TEXT NOT NULL DEFAULT '#3b82f6',
      capacity INTEGER NOT NULL DEFAULT 1,
      location TEXT,
      instructor TEXT,
      staff_id INTEGER REFERENCES staff(id) ON DELETE SET NULL,
      visibility TEXT NOT NULL DEFAULT 'public',
      days_of_week TEXT NOT NULL,
      start_time TEXT NOT NULL,
      duration_min INTEGER NOT NULL DEFAULT 60,
      start_date TEXT NOT NULL,
      end_date TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      requires_credit INTEGER NOT NULL DEFAULT 1,
      booking_cutoff_minutes INTEGER,
      cancel_cutoff_minutes INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE TABLE IF NOT EXISTS class_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      schedule_id INTEGER REFERENCES class_schedules(id) ON DELETE SET NULL,
      date TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT,
      category TEXT,
      color TEXT NOT NULL DEFAULT '#3b82f6',
      capacity INTEGER NOT NULL DEFAULT 1,
      location TEXT,
      instructor TEXT,
      staff_id INTEGER REFERENCES staff(id) ON DELETE SET NULL,
      visibility TEXT NOT NULL DEFAULT 'public',
      status TEXT NOT NULL DEFAULT 'scheduled',
      requires_credit INTEGER NOT NULL DEFAULT 1,
      booking_cutoff_minutes INTEGER,
      cancel_cutoff_minutes INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE INDEX IF NOT EXISTS idx_class_sessions_date ON class_sessions(date);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_class_sessions_schedule_slot
      ON class_sessions(schedule_id, date, start_time);

    CREATE TABLE IF NOT EXISTS session_bookings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL REFERENCES class_sessions(id) ON DELETE CASCADE,
      client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'booked',
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_session_bookings_unique
      ON session_bookings(session_id, client_id);
    CREATE INDEX IF NOT EXISTS idx_session_bookings_session
      ON session_bookings(session_id);
    CREATE INDEX IF NOT EXISTS idx_session_bookings_client
      ON session_bookings(client_id);

    CREATE TABLE IF NOT EXISTS membership_plans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      category TEXT,
      description TEXT,
      price_cents INTEGER NOT NULL DEFAULT 0,
      billing_interval TEXT NOT NULL DEFAULT 'month',
      billing_count INTEGER NOT NULL DEFAULT 1,
      unlimited_sessions INTEGER NOT NULL DEFAULT 0,
      sessions_quantity INTEGER NOT NULL DEFAULT 1,
      sync_usage_interval INTEGER NOT NULL DEFAULT 1,
      usage_interval TEXT,
      usage_count INTEGER,
      pro_rate_day INTEGER,
      presale_ends TEXT,
      visibility TEXT NOT NULL DEFAULT 'all',
      joining_fee_cents INTEGER NOT NULL DEFAULT 0,
      open_access INTEGER NOT NULL DEFAULT 0,
      priority_booking INTEGER NOT NULL DEFAULT 0,
      priority_booking_count INTEGER NOT NULL DEFAULT 1,
      priority_booking_unit TEXT NOT NULL DEFAULT 'day',
      linked_clients_limit INTEGER NOT NULL DEFAULT 0,
      for_sale INTEGER NOT NULL DEFAULT 1,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE TABLE IF NOT EXISTS client_memberships (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      membership_id INTEGER REFERENCES membership_plans(id) ON DELETE SET NULL,
      client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      membership_name TEXT NOT NULL,
      price_cents INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active',
      start_date TEXT NOT NULL,
      next_billing_date TEXT,
      end_date TEXT,
      stripe_customer_id TEXT,
      stripe_subscription_id TEXT,
      stripe_status TEXT,
      billing_migrated_at INTEGER,
      notes TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE INDEX IF NOT EXISTS idx_client_memberships_client
      ON client_memberships(client_id);
    CREATE INDEX IF NOT EXISTS idx_client_memberships_membership
      ON client_memberships(membership_id);

    CREATE TABLE IF NOT EXISTS membership_billing_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      stripe_event_id TEXT NOT NULL UNIQUE,
      stripe_invoice_id TEXT,
      client_membership_id INTEGER REFERENCES client_memberships(id) ON DELETE SET NULL,
      event_type TEXT NOT NULL,
      amount_cents INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE INDEX IF NOT EXISTS idx_membership_billing_events_membership
      ON membership_billing_events(client_membership_id);

    CREATE TABLE IF NOT EXISTS package_plans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      category TEXT,
      description TEXT,
      price_cents INTEGER NOT NULL DEFAULT 0,
      unlimited_sessions INTEGER NOT NULL DEFAULT 0,
      sessions_quantity INTEGER NOT NULL DEFAULT 1,
      unlimited_duration INTEGER NOT NULL DEFAULT 0,
      expiration_count INTEGER NOT NULL DEFAULT 1,
      expiration_interval TEXT NOT NULL DEFAULT 'month',
      single_purchase INTEGER NOT NULL DEFAULT 0,
      activate_on_first_booking INTEGER NOT NULL DEFAULT 0,
      auto_renewal INTEGER NOT NULL DEFAULT 0,
      restrict_to_members INTEGER NOT NULL DEFAULT 0,
      restricted_membership_ids TEXT,
      visibility TEXT NOT NULL DEFAULT 'all',
      open_access INTEGER NOT NULL DEFAULT 0,
      priority_booking INTEGER NOT NULL DEFAULT 0,
      priority_booking_count INTEGER NOT NULL DEFAULT 1,
      priority_booking_unit TEXT NOT NULL DEFAULT 'day',
      for_sale INTEGER NOT NULL DEFAULT 1,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE TABLE IF NOT EXISTS client_packages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      package_id INTEGER REFERENCES package_plans(id) ON DELETE SET NULL,
      client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      package_name TEXT NOT NULL,
      price_cents INTEGER NOT NULL DEFAULT 0,
      sessions_total INTEGER NOT NULL DEFAULT 0,
      unlimited_sessions INTEGER NOT NULL DEFAULT 0,
      sessions_used INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active',
      start_date TEXT NOT NULL,
      end_date TEXT,
      activated INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE INDEX IF NOT EXISTS idx_client_packages_client
      ON client_packages(client_id);
    CREATE INDEX IF NOT EXISTS idx_client_packages_package
      ON client_packages(package_id);

    CREATE TABLE IF NOT EXISTS staff (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT,
      phone TEXT,
      title TEXT,
      pay_type TEXT NOT NULL DEFAULT 'per_session',
      pay_rate_cents INTEGER NOT NULL DEFAULT 0,
      is_approved INTEGER NOT NULL DEFAULT 1,
      is_active INTEGER NOT NULL DEFAULT 1,
      notes TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE TABLE IF NOT EXISTS staff_shifts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
      date TEXT NOT NULL,
      start TEXT NOT NULL,
      "end" TEXT NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_staff_shifts_date ON staff_shifts(date);

    CREATE TABLE IF NOT EXISTS nutrition_plans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL DEFAULT 'New Nutrition Plan',
      type TEXT NOT NULL,
      macro_mode TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      tags TEXT,
      notes TEXT,
      upload_filename TEXT,
      upload_original_name TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE TABLE IF NOT EXISTS nutrition_days (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      plan_id INTEGER NOT NULL REFERENCES nutrition_plans(id) ON DELETE CASCADE,
      name TEXT NOT NULL DEFAULT 'Day 1',
      position INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      protein REAL NOT NULL DEFAULT 0,
      carbs REAL NOT NULL DEFAULT 0,
      fat REAL NOT NULL DEFAULT 0,
      calories REAL NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_nutrition_days_plan ON nutrition_days(plan_id);

    CREATE TABLE IF NOT EXISTS nutrition_meals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      day_id INTEGER NOT NULL REFERENCES nutrition_days(id) ON DELETE CASCADE,
      name TEXT NOT NULL DEFAULT 'Meal',
      position INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      protein REAL NOT NULL DEFAULT 0,
      carbs REAL NOT NULL DEFAULT 0,
      fat REAL NOT NULL DEFAULT 0,
      calories REAL NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_nutrition_meals_day ON nutrition_meals(day_id);

    CREATE TABLE IF NOT EXISTS nutrition_foods (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      meal_id INTEGER NOT NULL REFERENCES nutrition_meals(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      quantity REAL NOT NULL DEFAULT 1,
      unit TEXT,
      protein REAL NOT NULL DEFAULT 0,
      carbs REAL NOT NULL DEFAULT 0,
      fat REAL NOT NULL DEFAULT 0,
      calories REAL NOT NULL DEFAULT 0,
      position INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_nutrition_foods_meal ON nutrition_foods(meal_id);

    CREATE TABLE IF NOT EXISTS food_library (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      category TEXT,
      serving_size REAL NOT NULL DEFAULT 100,
      serving_unit TEXT NOT NULL DEFAULT 'g',
      protein REAL NOT NULL DEFAULT 0,
      carbs REAL NOT NULL DEFAULT 0,
      fat REAL NOT NULL DEFAULT 0,
      calories REAL NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE TABLE IF NOT EXISTS meal_templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL DEFAULT 'New Meal',
      category TEXT,
      notes TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE TABLE IF NOT EXISTS meal_template_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      meal_id INTEGER NOT NULL REFERENCES meal_templates(id) ON DELETE CASCADE,
      food_id INTEGER REFERENCES food_library(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      quantity REAL NOT NULL DEFAULT 1,
      unit TEXT,
      protein REAL NOT NULL DEFAULT 0,
      carbs REAL NOT NULL DEFAULT 0,
      fat REAL NOT NULL DEFAULT 0,
      calories REAL NOT NULL DEFAULT 0,
      position INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_meal_items_meal ON meal_template_items(meal_id);

    CREATE TABLE IF NOT EXISTS exercise_library (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      category TEXT,
      muscle_groups TEXT,
      equipment TEXT,
      video_url TEXT,
      image_url TEXT,
      instructions TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE TABLE IF NOT EXISTS workout_programs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL DEFAULT 'New Program',
      type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      tags TEXT,
      summary TEXT,
      content TEXT,
      upload_filename TEXT,
      upload_original_name TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE TABLE IF NOT EXISTS workout_days (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      program_id INTEGER NOT NULL REFERENCES workout_programs(id) ON DELETE CASCADE,
      name TEXT NOT NULL DEFAULT 'Day 1',
      position INTEGER NOT NULL DEFAULT 0,
      instructions TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_workout_days_program ON workout_days(program_id);

    -- exercise_id on workout_exercises/workout_items/circuit_items below is a
    -- plain nullable INTEGER, deliberately with NO FK — it's a SOFT reference
    -- into the CONTROL-plane exercise_library (global + per-tenant customs;
    -- see control.ts), not this tenant DB's own (legacy) exercise_library
    -- table above. A cross-DB FK isn't expressible in SQLite anyway, and it's
    -- already soft in practice: items denormalize name/muscle_groups and
    -- render never re-queries the library. Existing tenants get this via the
    -- "0003-drop-exercise-id-fk" TENANT_MIGRATIONS entry (./migrations);
    -- fresh tenants get it directly, right here [GEL T4].
    CREATE TABLE IF NOT EXISTS workout_exercises (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      day_id INTEGER NOT NULL REFERENCES workout_days(id) ON DELETE CASCADE,
      section TEXT NOT NULL DEFAULT 'workout',
      exercise_id INTEGER,
      name TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      sets INTEGER NOT NULL DEFAULT 0,
      reps TEXT,
      rest_seconds INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      muscle_groups TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_workout_exercises_day ON workout_exercises(day_id);

    CREATE TABLE IF NOT EXISTS workouts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL DEFAULT 'New Workout',
      tags TEXT,
      instructions TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    -- exercise_id: soft cross-DB reference, no FK — see workout_exercises above.
    CREATE TABLE IF NOT EXISTS workout_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      workout_id INTEGER NOT NULL REFERENCES workouts(id) ON DELETE CASCADE,
      section TEXT NOT NULL DEFAULT 'workout',
      exercise_id INTEGER,
      name TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      sets INTEGER NOT NULL DEFAULT 0,
      reps TEXT,
      rest_seconds INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      muscle_groups TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_workout_items_workout ON workout_items(workout_id);

    CREATE TABLE IF NOT EXISTS circuits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL DEFAULT 'New Circuit',
      tags TEXT,
      rounds INTEGER NOT NULL DEFAULT 3,
      rest_between_seconds INTEGER NOT NULL DEFAULT 0,
      instructions TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    -- exercise_id: soft cross-DB reference, no FK — see workout_exercises above.
    CREATE TABLE IF NOT EXISTS circuit_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      circuit_id INTEGER NOT NULL REFERENCES circuits(id) ON DELETE CASCADE,
      exercise_id INTEGER,
      name TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      sets INTEGER NOT NULL DEFAULT 0,
      reps TEXT,
      rest_seconds INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      muscle_groups TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_circuit_items_circuit ON circuit_items(circuit_id);

    CREATE TABLE IF NOT EXISTS automation_triggers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      key TEXT NOT NULL UNIQUE,
      enabled INTEGER NOT NULL DEFAULT 0,
      external_enabled INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE TABLE IF NOT EXISTS automation_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      trigger_key TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      channel TEXT NOT NULL DEFAULT 'chat',
      subject TEXT,
      template TEXT,
      attachment_filename TEXT,
      attachment_original TEXT,
      delay_value INTEGER NOT NULL DEFAULT 0,
      delay_unit TEXT NOT NULL DEFAULT 'minutes',
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_automation_messages_trigger ON automation_messages(trigger_key);

    CREATE TABLE IF NOT EXISTS automation_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      trigger_key TEXT NOT NULL,
      trigger_name TEXT NOT NULL,
      channel TEXT NOT NULL,
      subject TEXT,
      sent_to TEXT,
      status TEXT NOT NULL DEFAULT 'sent',
      message_position INTEGER,
      body TEXT,
      client_id INTEGER,
      lead_id INTEGER,
      error TEXT,
      sent_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_automation_log_trigger_sent ON automation_log(trigger_key, sent_at);

    CREATE TABLE IF NOT EXISTS forms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      is_default INTEGER NOT NULL DEFAULT 0,
      status INTEGER NOT NULL DEFAULT 1,
      trigger_status INTEGER NOT NULL DEFAULT 0,
      content TEXT,
      share_slug TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_forms_type ON forms(type);

    CREATE TABLE IF NOT EXISTS form_questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      form_id INTEGER NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
      section TEXT NOT NULL DEFAULT 'main',
      label TEXT NOT NULL,
      field_type TEXT NOT NULL DEFAULT 'short',
      options TEXT,
      required INTEGER NOT NULL DEFAULT 0,
      is_metric INTEGER NOT NULL DEFAULT 0,
      position INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_form_questions_form ON form_questions(form_id);

    -- Public submissions to a contact form (Batch 4c, improvement-plan-2026-08.md
    -- Theme D5). tenant_id is a logical stamp (server-resolved at submit time,
    -- never client input) — see schema.ts's formSubmissions comment.
    CREATE TABLE IF NOT EXISTS form_submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      form_id INTEGER NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
      tenant_id INTEGER NOT NULL,
      submitter_name TEXT,
      submitter_email TEXT,
      payload TEXT NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_form_submissions_form ON form_submissions(form_id);

    CREATE TABLE IF NOT EXISTS client_nutrition_plans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      plan_id INTEGER NOT NULL REFERENCES nutrition_plans(id) ON DELETE CASCADE,
      assigned_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_client_nutrition_uniq ON client_nutrition_plans(client_id, plan_id);
    CREATE INDEX IF NOT EXISTS idx_client_nutrition_client ON client_nutrition_plans(client_id);

    CREATE TABLE IF NOT EXISTS client_workout_programs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      program_id INTEGER NOT NULL REFERENCES workout_programs(id) ON DELETE CASCADE,
      assigned_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      start_day_position INTEGER NOT NULL DEFAULT 0,
      start_updated_at INTEGER
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_client_workout_uniq ON client_workout_programs(client_id, program_id);
    CREATE INDEX IF NOT EXISTS idx_client_workout_client ON client_workout_programs(client_id);

    CREATE TABLE IF NOT EXISTS leads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source TEXT NOT NULL DEFAULT 'manual',
      source_lead_id TEXT,
      campaign TEXT,
      first_name TEXT,
      last_name TEXT,
      email TEXT,
      phone TEXT,
      therapy_interest TEXT,
      notes TEXT,
      raw_payload TEXT,
      do_not_call INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'new',
      client_id INTEGER REFERENCES clients(id),
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status);
    CREATE INDEX IF NOT EXISTS idx_leads_source_dedup ON leads(source, source_lead_id);

    CREATE TABLE IF NOT EXISTS pipelines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      campaign_id INTEGER,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE TABLE IF NOT EXISTS pipeline_stages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pipeline_id INTEGER NOT NULL DEFAULT 1,
      name TEXT NOT NULL,
      colour TEXT NOT NULL,
      position INTEGER NOT NULL,
      role TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    -- The (pipeline_id, role) unique index is created in the guarded block
    -- below, AFTER pipeline_id is guaranteed to exist on older databases.

    CREATE TABLE IF NOT EXISTS scheduled_posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      carousel_set_id INTEGER NOT NULL REFERENCES carousel_sets(id) ON DELETE CASCADE,
      campaign_id INTEGER,
      channels TEXT NOT NULL DEFAULT '["facebook","instagram"]',
      scheduled_for INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'scheduled',
      error TEXT,
      last_attempt_at INTEGER,
      posted_at INTEGER,
      external_refs TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_scheduled_posts_due ON scheduled_posts(status, scheduled_for);

    CREATE TABLE IF NOT EXISTS automation_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      trigger_key TEXT NOT NULL,
      lead_id INTEGER,
      client_id INTEGER,
      channel TEXT NOT NULL,
      subject TEXT,
      body TEXT NOT NULL,
      send_to TEXT,
      due_at INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued',
      error TEXT,
      sent_at INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_automation_queue_due ON automation_queue(status, due_at);

    CREATE TABLE IF NOT EXISTS lead_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
      direction TEXT NOT NULL,
      channel TEXT,
      content TEXT NOT NULL,
      ai_generated INTEGER NOT NULL DEFAULT 0,
      sent_at INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE INDEX IF NOT EXISTS idx_lead_messages_lead ON lead_messages(lead_id);

    -- Voice agent calls (Phase 1). One row per call the AI voice agent places
    -- or answers, from the moment it is dialled: the call record is written
    -- BEFORE the provider is asked to dial, so a call that never connects (or
    -- whose webhook never arrives) is still visible as 'dialling' rather than
    -- vanishing. provider_call_id is the ElevenLabs conversation id, and the
    -- control-plane voice_call_index maps it back to (tenant, call) when the
    -- post-call webhook arrives with no session to resolve a tenant from.
    --
    -- duration_seconds/billed_minutes/cost_cents are what the tenant was
    -- actually charged (see lib/voice/usage.ts) — stored per call so a
    -- disputed line on a statement can be traced to one conversation, rather
    -- than recomputed later from a price that may since have changed.
    CREATE TABLE IF NOT EXISTS voice_calls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead_id INTEGER REFERENCES leads(id) ON DELETE SET NULL,
      direction TEXT NOT NULL DEFAULT 'outbound',   -- 'outbound' | 'inbound'
      status TEXT NOT NULL DEFAULT 'dialling',      -- 'dialling'|'completed'|'failed'|'no_answer'
      to_number TEXT,
      provider_call_id TEXT,
      agent_id TEXT,
      duration_seconds INTEGER NOT NULL DEFAULT 0,
      billed_minutes INTEGER NOT NULL DEFAULT 0,
      cost_cents INTEGER NOT NULL DEFAULT 0,
      outcome TEXT,                                 -- the agent's own summary of how it went
      transcript TEXT,
      recording_url TEXT,
      error TEXT,
      started_by TEXT,                              -- 'user:<id>' | 'system'
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      ended_at INTEGER
    );

    CREATE INDEX IF NOT EXISTS idx_voice_calls_lead ON voice_calls(lead_id, created_at);

    -- The dialler's work list: one pending row per lead the call flow has
    -- enrolled, with the instant it becomes due. A table rather than an
    -- in-memory timer because the process restarts on every deploy and a
    -- queued call must survive that — and because "who are we about to phone,
    -- and when" is a question an operator is entitled to be able to answer.
    --
    -- attempt counts calls ALREADY made (0 on enrolment), so the flow's
    -- maxAttempts is simply attempt >= maxAttempts -> stop.
    -- status: 'pending' (due at due_at) | 'done' | 'cancelled' | 'exhausted'.
    -- One pending row per lead at a time, enforced by the partial unique index.
    CREATE TABLE IF NOT EXISTS voice_call_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
      due_at INTEGER NOT NULL,
      attempt INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending',
      last_error TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE INDEX IF NOT EXISTS idx_voice_queue_due ON voice_call_queue(status, due_at);

    -- Saved post ideas (the ideas library). Generated ideas are ephemeral by
    -- nature -- a new Suggest ideas run replaces them -- so a good one that
    -- isn't wanted TODAY is lost. Saving copies the idea's fields as a
    -- snapshot rather than referencing the generation: the whole point is that
    -- it survives, and re-running the generator must never rewrite what an
    -- operator deliberately kept.
    --
    -- hook is UNIQUE per tenant so saving the same idea twice is a no-op
    -- rather than a growing pile of duplicates (the generator does repeat
    -- itself across runs).
    -- status: 'saved' (in the library) | 'used' (turned into a post) --
    -- used ideas are kept, not deleted, so an operator can see what has
    -- already been covered.
    CREATE TABLE IF NOT EXISTS post_ideas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pillar TEXT NOT NULL DEFAULT '',
      hook TEXT NOT NULL,
      teaches TEXT NOT NULL DEFAULT '',
      basis TEXT NOT NULL DEFAULT '',
      needs_source TEXT,
      status TEXT NOT NULL DEFAULT 'saved',
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      used_at INTEGER
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_post_ideas_hook ON post_ideas(hook);
    CREATE INDEX IF NOT EXISTS idx_post_ideas_status ON post_ideas(status, id);

    -- Every post idea this tenant has been SHOWN, whether or not they kept it.
    --
    -- post_ideas above only holds what an operator deliberately saved, so the
    -- generator had no idea what it had already proposed and "New ideas" kept
    -- returning the same angles. This is the exclusion ledger that fixes that:
    -- purely a memory of what has been on screen, fed back into the prompt and
    -- used to filter the reply (@/lib/ai/image/postIdeas). It is NOT a library
    -- -- nothing reads it for display -- so it is pruned to the most recent few
    -- hundred hooks rather than kept forever.
    CREATE TABLE IF NOT EXISTS post_idea_seen (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      hook TEXT NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_post_idea_seen_hook ON post_idea_seen(hook);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_voice_queue_one_pending ON voice_call_queue(lead_id)
      WHERE status = 'pending';
    CREATE UNIQUE INDEX IF NOT EXISTS idx_voice_calls_provider ON voice_calls(provider_call_id)
      WHERE provider_call_id IS NOT NULL;

    CREATE TABLE IF NOT EXISTS video_projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      aspect_ratio TEXT NOT NULL,
      target_seconds INTEGER NOT NULL DEFAULT 45,
      tone_notes TEXT,
      status TEXT NOT NULL DEFAULT 'queued',
      error TEXT,
      generation_stage TEXT,
      transcript_json TEXT,
      edit_config_json TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE TABLE IF NOT EXISTS video_assets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES video_projects(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      filename TEXT NOT NULL,
      original_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      duration_seconds REAL,
      width INTEGER,
      height INTEGER,
      rotation INTEGER NOT NULL DEFAULT 0,
      vision_summary TEXT,
      source_asset_id INTEGER,
      gen_provider TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE INDEX IF NOT EXISTS idx_video_assets_project ON video_assets(project_id);

    CREATE TABLE IF NOT EXISTS blog_posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      input_mode TEXT NOT NULL,
      source_video_project_id INTEGER REFERENCES video_projects(id) ON DELETE SET NULL,
      source_therapy_id INTEGER REFERENCES therapies(id) ON DELETE SET NULL,
      prompt TEXT,
      tone TEXT,
      target_words INTEGER NOT NULL DEFAULT 700,
      content TEXT,
      status TEXT NOT NULL DEFAULT 'generating',
      error TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE INDEX IF NOT EXISTS idx_blog_posts_created ON blog_posts(created_at);

    CREATE TABLE IF NOT EXISTS library_folders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      parent_id INTEGER REFERENCES library_folders(id) ON DELETE SET NULL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_library_folders_parent ON library_folders(parent_id);

    CREATE TABLE IF NOT EXISTS image_library_assets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      filename TEXT NOT NULL,
      original_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'image',
      size_bytes INTEGER NOT NULL,
      width INTEGER,
      height INTEGER,
      label TEXT,
      folder_id INTEGER REFERENCES library_folders(id) ON DELETE SET NULL,
      ai_description TEXT,
      ai_tags TEXT,
      focal_x REAL,
      focal_y REAL,
      ai_quality INTEGER,
      exclude_from_ai INTEGER NOT NULL DEFAULT 0,
      ai_indexed_at INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE TABLE IF NOT EXISTS image_designs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      template_id TEXT NOT NULL,
      aspect_ratio TEXT NOT NULL,
      heading_text TEXT NOT NULL DEFAULT '',
      body_text TEXT NOT NULL DEFAULT '',
      tagline TEXT,
      accent_color TEXT NOT NULL DEFAULT '#2c6ce0',
      background_asset_id INTEGER REFERENCES image_library_assets(id) ON DELETE SET NULL,
      background_fit TEXT NOT NULL DEFAULT 'cover',
      background_offset_x REAL NOT NULL DEFAULT 0.5,
      background_offset_y REAL NOT NULL DEFAULT 0.5,
      background_zoom REAL NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE INDEX IF NOT EXISTS idx_image_designs_created ON image_designs(created_at);

    CREATE TABLE IF NOT EXISTS carousel_sets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      show_logo INTEGER NOT NULL DEFAULT 1,
      generation_status TEXT,
      generation_error TEXT,
      generation_started_at INTEGER,
      generation_stage TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE TABLE IF NOT EXISTS carousel_slides (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      carousel_set_id INTEGER NOT NULL REFERENCES carousel_sets(id) ON DELETE CASCADE,
      slot_key TEXT NOT NULL DEFAULT 'default',
      slide_order INTEGER NOT NULL DEFAULT 0,
      template_id TEXT NOT NULL,
      aspect_ratio TEXT NOT NULL,
      heading_text TEXT NOT NULL DEFAULT '',
      body_text TEXT NOT NULL DEFAULT '',
      tagline TEXT,
      caption TEXT NOT NULL DEFAULT '',
      heading_font TEXT,
      body_font TEXT,
      accent_color TEXT NOT NULL DEFAULT '#2c6ce0',
      background_color TEXT,
      background_asset_id INTEGER REFERENCES image_library_assets(id) ON DELETE SET NULL,
      background_fit TEXT NOT NULL DEFAULT 'cover',
      background_offset_x REAL NOT NULL DEFAULT 0.5,
      background_offset_y REAL NOT NULL DEFAULT 0.5,
      background_zoom REAL NOT NULL DEFAULT 1,
      image_status TEXT,
      image_prompt TEXT,
      image_error TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE INDEX IF NOT EXISTS idx_carousel_slides_set ON carousel_slides(carousel_set_id, slide_order);

    -- ── Campaign Engine (Slice 1) ────────────────────────────────────────────
    -- Seasonal campaign kit the Marketing agent builds one artifact at a time.
    -- campaigns is the kit container; campaign_assets is one row per artifact
    -- (offer/blog/social/email/ad_copy/video_script), ordered by sort_order.
    CREATE TABLE IF NOT EXISTS campaigns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      slug TEXT NOT NULL,
      season TEXT,
      starts_on TEXT,
      ends_on TEXT,
      offer TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'building',
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE TABLE IF NOT EXISTS campaign_assets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending',
      external_kind TEXT,
      external_id INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE INDEX IF NOT EXISTS idx_campaign_assets_campaign ON campaign_assets(campaign_id, sort_order);

    -- ============ CMS (multi-site) ============
    -- A first-class website managed by the agency. Content below is scoped by
    -- site_id. A site optionally links to a CRM clinic tenant (informational).
    CREATE TABLE IF NOT EXISTS sites (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      linked_tenant_slug TEXT,
      primary_host TEXT,
      meta_pixel_id TEXT,
      google_tag_id TEXT,
      google_site_verification TEXT,
      default_locale TEXT NOT NULL DEFAULT 'en',
      theme_json TEXT,
      status TEXT NOT NULL DEFAULT 'draft',
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    -- Site-scoped media library (modeled on image_library_assets).
    CREATE TABLE IF NOT EXISTS media_assets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
      filename TEXT NOT NULL,
      original_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      width INTEGER,
      height INTEGER,
      alt TEXT,
      label TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_media_assets_site ON media_assets(site_id);

    -- One row per coded page-template instance per site. Drives SEO + block
    -- scoping + sitemap. template_id maps to the in-code template registry.
    CREATE TABLE IF NOT EXISTS pages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
      page_key TEXT NOT NULL,
      path TEXT NOT NULL,
      title TEXT,
      template_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      published_at INTEGER,
      sort_order INTEGER NOT NULL DEFAULT 0,
      show_in_sitemap INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      UNIQUE(site_id, path)
    );
    CREATE INDEX IF NOT EXISTS idx_pages_site ON pages(site_id);

    -- Named editable slots a coded template reads. page_id NULL = site-global
    -- block (e.g. header/footer/contact line).
    CREATE TABLE IF NOT EXISTS content_blocks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
      page_id INTEGER REFERENCES pages(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'richtext',
      value TEXT,
      media_asset_id INTEGER REFERENCES media_assets(id) ON DELETE SET NULL,
      updated_by INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      UNIQUE(site_id, page_id, name)
    );
    CREATE INDEX IF NOT EXISTS idx_content_blocks_lookup ON content_blocks(site_id, page_id, name);

    -- Every published version of a page, so an edit is never final.
    --
    -- A page had exactly one body, which meant any write was irreversible and
    -- the only way to protect a client's edit was to lock the whole page
    -- against ours. With a history, an overwrite stops being a decision
    -- nobody can take back.
    --
    -- The body column is the WHOLE stored block (head + content + tail), not
    -- just the editable middle: restoring half a page would leave its
    -- stylesheet and its markup from different moments.
    CREATE TABLE IF NOT EXISTS page_revisions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
      page_id INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      -- Who or what wrote it: 'studio' | 'agent' | 'deploy' | 'restore'
      -- | 'baseline' (the state found before history existed).
      source TEXT NOT NULL DEFAULT 'studio',
      created_by INTEGER,
      note TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_page_revisions_page ON page_revisions(site_id, page_id, created_at DESC);
    -- SQLite treats NULLs as distinct in UNIQUE, so enforce global-block
    -- uniqueness (page_id IS NULL) with a partial index.
    CREATE UNIQUE INDEX IF NOT EXISTS idx_content_blocks_global ON content_blocks(site_id, name) WHERE page_id IS NULL;

    -- Per-page SEO metadata (1:1 with pages). Blog-post SEO lives on blog_posts.
    CREATE TABLE IF NOT EXISTS seo_meta (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
      page_id INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
      seo_title TEXT,
      seo_description TEXT,
      canonical_url TEXT,
      og_image_asset_id INTEGER REFERENCES media_assets(id) ON DELETE SET NULL,
      robots TEXT NOT NULL DEFAULT 'index,follow',
      json_ld TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      UNIQUE(site_id, page_id)
    );

    -- "Request a new website" submissions. A request does NOT create a site;
    -- the agency reviews and fulfils it (which provisions the site).
    CREATE TABLE IF NOT EXISTS site_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_name TEXT NOT NULL,
      contact_name TEXT,
      contact_email TEXT,
      notes TEXT,
      status TEXT NOT NULL DEFAULT 'new',
      site_id INTEGER REFERENCES sites(id) ON DELETE SET NULL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE TABLE IF NOT EXISTS activity_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL,
      message TEXT NOT NULL,
      meta TEXT,
      actor TEXT,
      lead_id INTEGER,
      client_id INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
  `);
  {
    const actCols = new Set(
      (sqlite.prepare("PRAGMA table_info(activity_log)").all() as { name: string }[]).map((c) => c.name),
    );
    if (!actCols.has("actor")) sqlite.exec("ALTER TABLE activity_log ADD COLUMN actor TEXT");
    if (!actCols.has("lead_id")) sqlite.exec("ALTER TABLE activity_log ADD COLUMN lead_id INTEGER");
    if (!actCols.has("client_id")) sqlite.exec("ALTER TABLE activity_log ADD COLUMN client_id INTEGER");
    sqlite.exec(`
      CREATE INDEX IF NOT EXISTS idx_activity_log_lead_created ON activity_log(lead_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_activity_log_client_created ON activity_log(client_id, created_at);
    `);
  }
  sqlite.exec(`

    CREATE INDEX IF NOT EXISTS idx_appointments_date ON appointments(date);
    CREATE INDEX IF NOT EXISTS idx_appointments_client ON appointments(client_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_client ON sessions(client_id);
    CREATE INDEX IF NOT EXISTS idx_packages_client ON packages(client_id);
    CREATE INDEX IF NOT EXISTS idx_payments_client ON payments(client_id);

    -- ── Agentic OS: agent registry ──────────────────────────────────────────
    -- One row per role-based agent this tenant can run. 'instructions' is a
    -- tenant-editable custom layer over that agent's built-in system prompt;
    -- 'status' gates whether it's actually invoked (later tasks wire this up).
    CREATE TABLE IF NOT EXISTS agents (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      key           TEXT NOT NULL UNIQUE,     -- 'orchestrator'|'sales'|'seo'|'marketing'|'operations'|'finance'
      name          TEXT NOT NULL,
      status        TEXT NOT NULL DEFAULT 'dormant', -- 'active'|'dormant'
      instructions    TEXT NOT NULL DEFAULT '',  -- tenant-editable custom layer
      model           TEXT NOT NULL DEFAULT 'claude-sonnet-5-6',
      thinking_effort TEXT NOT NULL DEFAULT 'medium',
      updated_at      INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_agents_key ON agents(key);

    -- Reusable instruction blocks an agent can be given. Per tenant, because
    -- one client's house rules are not another's. Which agents use one is on
    -- the agent (agents.enabled_skills), not here, so a skill can serve
    -- several without being copied.
    CREATE TABLE IF NOT EXISTS skills (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      name         TEXT NOT NULL,
      description  TEXT NOT NULL DEFAULT '',
      body         TEXT NOT NULL DEFAULT '',
      load_mode    TEXT NOT NULL DEFAULT 'always',  -- 'always' | 'onDemand'
      created_at   INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at   INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    -- ── Agentic OS: durable runs (DR1) ───────────────────────────────────────
    -- One row per agent run on the specialist chat route
    -- (/api/agents/[key]/chat). Persists progress + the final result/pending
    -- writes so a run survives a client disconnect (refresh/navigate/close) —
    -- see src/lib/agents/runStore.ts.
    CREATE TABLE IF NOT EXISTS agent_runs (
      id              TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      agent_key       TEXT NOT NULL,
      model           TEXT NOT NULL,
      status          TEXT NOT NULL DEFAULT 'running',  -- 'running'|'awaiting_approval'|'done'|'error'
      text            TEXT NOT NULL DEFAULT '',
      pending         TEXT,        -- JSON PendingWrite[]
      artifacts       TEXT,        -- JSON ToolArtifact[]
      error           TEXT,
      created_at      INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at      INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_agent_runs_convo ON agent_runs(conversation_id, created_at);
  `);

  // Column-add migrations for older DBs. Each runs once; PRAGMA tells us if the
  // column is already there. Wrapped in try/catch in case of weirdness. These
  // are carried over verbatim from the single-tenant schema (minus the
  // users tenancy-cols migration, which is control-plane only now).

  // Pipeline journey stage: a single mutually-exclusive funnel stage per lead.
  try {
    const cols = sqlite
      .prepare("PRAGMA table_info(leads)")
      .all() as Array<{ name: string }>;
    if (!cols.find((c) => c.name === "pipeline_stage")) {
      sqlite.exec(
        "ALTER TABLE leads ADD COLUMN pipeline_stage TEXT NOT NULL DEFAULT 'new_lead'",
      );
      sqlite.exec(
        `UPDATE leads SET pipeline_stage = CASE status
           WHEN 'replied' THEN 'hot_lead'
           WHEN 'booked' THEN 'consultation_booked'
           WHEN 'lost' THEN 'lost'
           ELSE 'new_lead' END`,
      );
    }
  } catch (err) {
    console.error("[db] leads pipeline_stage migration failed:", err);
  }

  // Meta (Facebook) Pixel, per site. Existing tenant DBs predate it; the
  // CREATE above only applies to fresh installs, so add it once here —
  // PRAGMA-guarded, mirroring every other column-add in this function.
  try {
    const siteCols = sqlite.prepare("PRAGMA table_info(sites)").all() as Array<{ name: string }>;
    if (!siteCols.some((c) => c.name === "meta_pixel_id")) {
      sqlite.exec("ALTER TABLE sites ADD COLUMN meta_pixel_id TEXT");
    }
    if (!siteCols.some((c) => c.name === "google_tag_id")) {
      sqlite.exec("ALTER TABLE sites ADD COLUMN google_tag_id TEXT");
    }
    if (!siteCols.some((c) => c.name === "google_site_verification")) {
      sqlite.exec("ALTER TABLE sites ADD COLUMN google_site_verification TEXT");
    }
    // Meta Conversions API (lib/facebook/capi.ts): sealed token + test code.
    if (!siteCols.some((c) => c.name === "meta_capi_token")) {
      sqlite.exec("ALTER TABLE sites ADD COLUMN meta_capi_token TEXT");
    }
    if (!siteCols.some((c) => c.name === "meta_capi_test_code")) {
      sqlite.exec("ALTER TABLE sites ADD COLUMN meta_capi_test_code TEXT");
    }
  } catch (err) {
    console.error("[db] sites meta_pixel_id migration failed:", err);
  }

  try {
    const cols = sqlite.prepare("PRAGMA table_info(leads)").all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === "stage_id")) {
      sqlite.exec("ALTER TABLE leads ADD COLUMN stage_id INTEGER REFERENCES pipeline_stages(id)");
    }
    // Voice do-not-call (Phase 1). Existing tenant DBs predate it; the CREATE
    // above only applies to fresh installs, so add it once here (PRAGMA-
    // guarded, mirroring every other column-add in this function).
    if (!cols.some((c) => c.name === "do_not_call")) {
      sqlite.exec("ALTER TABLE leads ADD COLUMN do_not_call INTEGER NOT NULL DEFAULT 0");
    }
  } catch (err) {
    console.error("[db] leads stage_id migration failed:", err);
  }

  // Pipelines (one board per campaign): stages and leads each carry the
  // pipeline they belong to, defaulting to 1 = the default pipeline that
  // migration 0005 seeds. The role-uniqueness index moves from (role) to
  // (pipeline_id, role) so every board can have its own "new"/"won"/... --
  // done HERE rather than in the CREATE block because on an existing database
  // the column has to exist before an index can name it.
  try {
    const stageCols = sqlite.prepare("PRAGMA table_info(pipeline_stages)").all() as Array<{ name: string }>;
    if (!stageCols.some((c) => c.name === "pipeline_id")) {
      sqlite.exec("ALTER TABLE pipeline_stages ADD COLUMN pipeline_id INTEGER NOT NULL DEFAULT 1");
    }
    sqlite.exec("DROP INDEX IF EXISTS idx_pipeline_stages_role");
    sqlite.exec(
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_pipeline_stages_pipeline_role ON pipeline_stages(pipeline_id, role)",
    );
    const leadCols = sqlite.prepare("PRAGMA table_info(leads)").all() as Array<{ name: string }>;
    if (!leadCols.some((c) => c.name === "pipeline_id")) {
      sqlite.exec("ALTER TABLE leads ADD COLUMN pipeline_id INTEGER NOT NULL DEFAULT 1");
    }
  } catch (err) {
    console.error("[db] pipelines migration failed:", err);
  }

  // Campaign Engine (Slice 5): manual ad-spend input the CFA/ROAS scoreboard
  // computes from. Additive/idempotent like every guard in this block.
  try {
    const campCols = sqlite
      .prepare("PRAGMA table_info(campaigns)")
      .all() as Array<{ name: string }>;
    if (!campCols.some((c) => c.name === "ad_spend_cents")) {
      sqlite.exec("ALTER TABLE campaigns ADD COLUMN ad_spend_cents INTEGER NOT NULL DEFAULT 0");
    }
  } catch (err) {
    console.error("[db] campaigns ad_spend_cents migration failed:", err);
  }

  // Offers can say "use within N days of buying" (lib/offers/model.ts expiryFor).
  // The offers CREATE only applies to fresh installs, so add the column here.
  try {
    const offerCols = sqlite.prepare("PRAGMA table_info(offers)").all() as Array<{ name: string }>;
    if (offerCols.length > 0 && !offerCols.some((c) => c.name === "use_within_days")) {
      sqlite.exec("ALTER TABLE offers ADD COLUMN use_within_days INTEGER");
    }
  } catch (err) {
    console.error("[db] offers use_within_days migration failed:", err);
  }

  // Ad-only offers: when set, a campaign's offers show only to visitors who
  // arrive with ?k=<key> (the link used in the ads). See lib/offers/access.ts.
  try {
    const cols = sqlite.prepare("PRAGMA table_info(campaigns)").all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === "offer_access_key")) sqlite.exec("ALTER TABLE campaigns ADD COLUMN offer_access_key TEXT");
  } catch (err) {
    console.error("[db] campaigns offer_access_key migration failed:", err);
  }

  // Campaign Engine (this task): landing-page view counter, bumped by the
  // public campaign landing route once per genuinely-served render. Additive/
  // idempotent like every guard in this block.
  try {
    const campViewCols = sqlite
      .prepare("PRAGMA table_info(campaigns)")
      .all() as Array<{ name: string }>;
    if (!campViewCols.some((c) => c.name === "landing_views")) {
      sqlite.exec("ALTER TABLE campaigns ADD COLUMN landing_views INTEGER NOT NULL DEFAULT 0");
    }
  } catch (err) {
    console.error("[db] campaigns landing_views migration failed:", err);
  }

  // Per-slide heading size override, as a multiplier on the template's own
  // auto-fit ceiling. 1 = unchanged, which is what every existing slide gets.
  // Additive/idempotent.
  try {
    const slideCols = sqlite
      .prepare("PRAGMA table_info(carousel_slides)")
      .all() as Array<{ name: string }>;
    if (slideCols.length > 0 && !slideCols.some((c) => c.name === "heading_scale")) {
      sqlite.exec(
        "ALTER TABLE carousel_slides ADD COLUMN heading_scale REAL NOT NULL DEFAULT 1",
      );
    }
  } catch (err) {
    console.error("[db] carousel_slides heading_scale migration failed:", err);
  }

  // An AI-composed layout spec (lib/design/grammar.ts), stored as JSON beside
  // the content columns it does NOT duplicate — structure here, content and
  // colour on the row. Null for every slide on a fixed template, which is all
  // of them until a tenant has a design system. Additive/idempotent.
  try {
    const layoutCols = sqlite
      .prepare("PRAGMA table_info(carousel_slides)")
      .all() as Array<{ name: string }>;
    if (layoutCols.length > 0 && !layoutCols.some((c) => c.name === "layout_json")) {
      sqlite.exec("ALTER TABLE carousel_slides ADD COLUMN layout_json TEXT");
    }
  } catch (err) {
    console.error("[db] carousel_slides layout_json migration failed:", err);
  }

  // AI-designed slides: the authored HTML and the PNG rendered from it. The
  // HTML is the source of truth; the render is derived and can be rebuilt.
  // Additive/idempotent, like every guard in this block.
  try {
    const designCols = sqlite
      .prepare("PRAGMA table_info(carousel_slides)")
      .all() as Array<{ name: string }>;
    if (designCols.length > 0 && !designCols.some((c) => c.name === "design_html")) {
      sqlite.exec("ALTER TABLE carousel_slides ADD COLUMN design_html TEXT");
    }
    if (designCols.length > 0 && !designCols.some((c) => c.name === "render_filename")) {
      sqlite.exec("ALTER TABLE carousel_slides ADD COLUMN render_filename TEXT");
    }
    if (designCols.length > 0 && !designCols.some((c) => c.name === "photo_asset_ids")) {
      sqlite.exec("ALTER TABLE carousel_slides ADD COLUMN photo_asset_ids TEXT");
    }
    if (designCols.length > 0 && !designCols.some((c) => c.name === "photo_scenes")) {
      sqlite.exec("ALTER TABLE carousel_slides ADD COLUMN photo_scenes TEXT");
    }
    // A template slide's picture as the editor last drew it, saved when it is
    // scheduled or posted: template slides are painted in the browser, so the
    // publisher has no other image to send. Separate from render_filename,
    // which belongs to designed slides (and outlives a switch to a template).
    if (designCols.length > 0 && !designCols.some((c) => c.name === "snapshot_filename")) {
      sqlite.exec("ALTER TABLE carousel_slides ADD COLUMN snapshot_filename TEXT");
    }
    if (designCols.length > 0 && !designCols.some((c) => c.name === "archetype_spec")) {
      sqlite.exec("ALTER TABLE carousel_slides ADD COLUMN archetype_spec TEXT");
    }
  } catch (err) {
    console.error("[db] carousel_slides design columns migration failed:", err);
  }

  // Vision index metadata & AI exclusion flag for image_library_assets.
  // Additive/idempotent on every tenant DB open.
  try {
    const libCols = sqlite
      .prepare("PRAGMA table_info(image_library_assets)")
      .all() as Array<{ name: string }>;
    if (libCols.length > 0) {
      const has = (name: string) => libCols.some((c) => c.name === name);
      if (!has("ai_description")) sqlite.exec("ALTER TABLE image_library_assets ADD COLUMN ai_description TEXT");
      if (!has("ai_tags")) sqlite.exec("ALTER TABLE image_library_assets ADD COLUMN ai_tags TEXT");
      if (!has("focal_x")) sqlite.exec("ALTER TABLE image_library_assets ADD COLUMN focal_x REAL");
      if (!has("focal_y")) sqlite.exec("ALTER TABLE image_library_assets ADD COLUMN focal_y REAL");
      if (!has("ai_quality")) sqlite.exec("ALTER TABLE image_library_assets ADD COLUMN ai_quality INTEGER");
      if (!has("exclude_from_ai")) sqlite.exec("ALTER TABLE image_library_assets ADD COLUMN exclude_from_ai INTEGER NOT NULL DEFAULT 0");
      if (!has("ai_indexed_at")) sqlite.exec("ALTER TABLE image_library_assets ADD COLUMN ai_indexed_at INTEGER");
    }
  } catch (err) {
    console.error("[db] image_library_assets AI index columns migration failed:", err);
  }

  // AI-suggested rotation for video clips shot with the camera physically
  // turned (landscape file, no rotation metadata). A suggestion only — the
  // operator confirms before it's applied to `rotation`. Additive/idempotent.
  try {
    const assetCols = sqlite
      .prepare("PRAGMA table_info(video_assets)")
      .all() as Array<{ name: string }>;
    if (assetCols.length > 0 && !assetCols.some((c) => c.name === "suggested_rotation")) {
      sqlite.exec(
        "ALTER TABLE video_assets ADD COLUMN suggested_rotation INTEGER NOT NULL DEFAULT 0",
      );
    }
  } catch (err) {
    console.error("[db] video_assets suggested_rotation migration failed:", err);
  }

  // The rotation that came from the file's own metadata (the display matrix the
  // BROWSER applies by itself). `rotation` is the effective/desired value; the
  // preview rotates by the delta between them. Additive/idempotent — existing
  // rows default to 0.
  try {
    const metaRotCols = sqlite
      .prepare("PRAGMA table_info(video_assets)")
      .all() as Array<{ name: string }>;
    if (metaRotCols.length > 0 && !metaRotCols.some((c) => c.name === "meta_rotation")) {
      sqlite.exec(
        "ALTER TABLE video_assets ADD COLUMN meta_rotation INTEGER NOT NULL DEFAULT 0",
      );
    }
  } catch (err) {
    console.error("[db] video_assets meta_rotation migration failed:", err);
  }

  // AI-generated b-roll: a clip row exists while fal renders it, so the editor
  // can show a "generating" placeholder and poll. Additive/idempotent.
  try {
    const genCols = sqlite
      .prepare("PRAGMA table_info(video_assets)")
      .all() as Array<{ name: string }>;
    if (genCols.length > 0) {
      if (!genCols.some((c) => c.name === "gen_status")) {
        sqlite.exec("ALTER TABLE video_assets ADD COLUMN gen_status TEXT");
      }
      if (!genCols.some((c) => c.name === "gen_prompt")) {
        sqlite.exec("ALTER TABLE video_assets ADD COLUMN gen_prompt TEXT");
      }
      if (!genCols.some((c) => c.name === "gen_error")) {
        sqlite.exec("ALTER TABLE video_assets ADD COLUMN gen_error TEXT");
      }
      if (!genCols.some((c) => c.name === "vision_summary")) {
        sqlite.exec("ALTER TABLE video_assets ADD COLUMN vision_summary TEXT");
      }
      if (!genCols.some((c) => c.name === "source_asset_id")) {
        sqlite.exec("ALTER TABLE video_assets ADD COLUMN source_asset_id INTEGER");
      }
      if (!genCols.some((c) => c.name === "gen_provider")) {
        sqlite.exec("ALTER TABLE video_assets ADD COLUMN gen_provider TEXT");
      }
    }
  } catch (err) {
    console.error("[db] video_assets gen_* migration failed:", err);
  }

  // Agent tool-access toggles: a JSON array of tool names the agent may NOT use
  // (the disabled set). Null = nothing disabled = every tool on. Additive/
  // idempotent like every guard in this block. See agents.disabledTools
  // (schema.ts) + parseDisabledTools (@/lib/agents/registry).
  try {
    const agentCols = sqlite
      .prepare("PRAGMA table_info(agents)")
      .all() as Array<{ name: string }>;
    if (!agentCols.some((c) => c.name === "disabled_tools")) {
      sqlite.exec("ALTER TABLE agents ADD COLUMN disabled_tools TEXT");
    }
  } catch (err) {
    console.error("[db] agents disabled_tools migration failed:", err);
  }

  try {
    const cols = sqlite
      .prepare("PRAGMA table_info(gift_vouchers)")
      .all() as Array<{ name: string }>;
    if (!cols.find((c) => c.name === "balance_eur")) {
      sqlite.exec(
        "ALTER TABLE gift_vouchers ADD COLUMN balance_eur REAL NOT NULL DEFAULT 0",
      );
      sqlite.exec(
        "UPDATE gift_vouchers SET balance_eur = CASE WHEN is_redeemed = 1 THEN 0 ELSE value_eur END",
      );
    }
  } catch (err) {
    console.error("[db] balance_eur migration failed:", err);
  }

  try {
    const cols = sqlite
      .prepare("PRAGMA table_info(block_outs)")
      .all() as Array<{ name: string }>;
    if (!cols.find((c) => c.name === "days_of_week")) {
      sqlite.exec("ALTER TABLE block_outs ADD COLUMN days_of_week TEXT");
      sqlite.exec(
        "UPDATE block_outs SET days_of_week = CAST(day_of_week AS TEXT) WHERE type = 'recurring' AND day_of_week IS NOT NULL AND days_of_week IS NULL",
      );
    }
    if (!cols.find((c) => c.name === "therapy_ids")) {
      sqlite.exec("ALTER TABLE block_outs ADD COLUMN therapy_ids TEXT");
    }
  } catch (err) {
    console.error("[db] days_of_week migration failed:", err);
  }

  try {
    const cols = sqlite
      .prepare("PRAGMA table_info(gift_vouchers)")
      .all() as Array<{ name: string }>;
    if (!cols.find((c) => c.name === "purchaser_client_id")) {
      sqlite.exec(
        "ALTER TABLE gift_vouchers ADD COLUMN purchaser_client_id INTEGER REFERENCES clients(id)",
      );
    }
    if (!cols.find((c) => c.name === "recipient_client_id")) {
      sqlite.exec(
        "ALTER TABLE gift_vouchers ADD COLUMN recipient_client_id INTEGER REFERENCES clients(id)",
      );
    }
  } catch (err) {
    console.error("[db] gift_vouchers client-link migration failed:", err);
  }

  try {
    const cols = sqlite
      .prepare("PRAGMA table_info(image_designs)")
      .all() as Array<{ name: string }>;
    if (cols.length > 0 && !cols.find((c) => c.name === "tagline")) {
      sqlite.exec("ALTER TABLE image_designs ADD COLUMN tagline TEXT");
    }
  } catch (err) {
    console.error("[db] image_designs tagline migration failed:", err);
  }

  try {
    const cols = sqlite
      .prepare("PRAGMA table_info(video_assets)")
      .all() as Array<{ name: string }>;
    if (cols.length > 0 && !cols.find((c) => c.name === "rotation")) {
      sqlite.exec(
        "ALTER TABLE video_assets ADD COLUMN rotation INTEGER NOT NULL DEFAULT 0",
      );
    }
  } catch (err) {
    console.error("[db] video_assets rotation migration failed:", err);
  }

  try {
    const cols = sqlite
      .prepare("PRAGMA table_info(carousel_slides)")
      .all() as Array<{ name: string }>;
    if (cols.length > 0 && !cols.find((c) => c.name === "caption")) {
      sqlite.exec(
        "ALTER TABLE carousel_slides ADD COLUMN caption TEXT NOT NULL DEFAULT ''",
      );
    }
    if (cols.length > 0 && !cols.find((c) => c.name === "heading_font")) {
      sqlite.exec("ALTER TABLE carousel_slides ADD COLUMN heading_font TEXT");
    }
    if (cols.length > 0 && !cols.find((c) => c.name === "body_font")) {
      sqlite.exec("ALTER TABLE carousel_slides ADD COLUMN body_font TEXT");
    }
    if (cols.length > 0 && !cols.find((c) => c.name === "background_color")) {
      sqlite.exec("ALTER TABLE carousel_slides ADD COLUMN background_color TEXT");
    }
  } catch (err) {
    console.error("[db] carousel_slides caption migration failed:", err);
  }

  // Carousel AI-imagery + logo columns (2026-08-17): additive, nullable/defaulted.
  try {
    const cols = sqlite
      .prepare("PRAGMA table_info(carousel_slides)")
      .all() as Array<{ name: string }>;
    if (!cols.find((c) => c.name === "image_status")) {
      sqlite.exec("ALTER TABLE carousel_slides ADD COLUMN image_status TEXT");
    }
    if (!cols.find((c) => c.name === "image_prompt")) {
      sqlite.exec("ALTER TABLE carousel_slides ADD COLUMN image_prompt TEXT");
    }
    if (!cols.find((c) => c.name === "image_error")) {
      sqlite.exec("ALTER TABLE carousel_slides ADD COLUMN image_error TEXT");
    }
    const setCols = sqlite
      .prepare("PRAGMA table_info(carousel_sets)")
      .all() as Array<{ name: string }>;
    if (!setCols.find((c) => c.name === "show_logo")) {
      sqlite.exec(
        "ALTER TABLE carousel_sets ADD COLUMN show_logo INTEGER NOT NULL DEFAULT 1",
      );
    }
    // Generation runs DETACHED from the request that started it, so its state
    // has to live somewhere the next page load can find it -- navigating away
    // mid-generation used to lose the whole thing.
    if (!setCols.find((c) => c.name === "generation_status")) {
      sqlite.exec("ALTER TABLE carousel_sets ADD COLUMN generation_status TEXT");
    }
    if (!setCols.find((c) => c.name === "generation_error")) {
      sqlite.exec("ALTER TABLE carousel_sets ADD COLUMN generation_error TEXT");
    }
    if (!setCols.find((c) => c.name === "generation_started_at")) {
      sqlite.exec("ALTER TABLE carousel_sets ADD COLUMN generation_started_at INTEGER");
    }
    if (!setCols.find((c) => c.name === "generation_stage")) {
      sqlite.exec("ALTER TABLE carousel_sets ADD COLUMN generation_stage TEXT");
    }
    // Ads (Content Studio > New ad): a design that is one version of an ad
    // carries the ad's id, its position, and that version's ad copy.
    if (!setCols.find((c) => c.name === "ad_creative_id")) {
      sqlite.exec("ALTER TABLE carousel_sets ADD COLUMN ad_creative_id INTEGER");
    }
    if (!setCols.find((c) => c.name === "ad_variant")) {
      sqlite.exec("ALTER TABLE carousel_sets ADD COLUMN ad_variant INTEGER");
    }
    if (!setCols.find((c) => c.name === "ad_copy")) {
      sqlite.exec("ALTER TABLE carousel_sets ADD COLUMN ad_copy TEXT");
    }
  } catch (err) {
    console.error("[db] carousel imagery migration failed:", err);
  }

  // Skills (per-tenant instruction blocks) landed after these databases did:
  // create the table and the agent's allowlist column on an existing tenant.
  // Additive and PRAGMA-guarded, like every migration above it.
  try {
    sqlite.exec(`
      CREATE TABLE IF NOT EXISTS skills (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        name         TEXT NOT NULL,
        description  TEXT NOT NULL DEFAULT '',
        body         TEXT NOT NULL DEFAULT '',
        created_at   INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
        updated_at   INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
      );
    `);
    const agentCols = sqlite.prepare("PRAGMA table_info(agents)").all() as { name: string }[];
    if (agentCols.length > 0 && !agentCols.find((c) => c.name === "enabled_skills")) {
      sqlite.exec("ALTER TABLE agents ADD COLUMN enabled_skills TEXT");
    }
    if (agentCols.length > 0 && !agentCols.find((c) => c.name === "thinking_effort")) {
      sqlite.exec("ALTER TABLE agents ADD COLUMN thinking_effort TEXT NOT NULL DEFAULT 'medium'");
    }
    const skillCols = sqlite.prepare("PRAGMA table_info(skills)").all() as { name: string }[];
    if (skillCols.length > 0 && !skillCols.find((c) => c.name === "load_mode")) {
      // Defaults to 'always', which is what every skill written before this
      // column existed already did.
      sqlite.exec("ALTER TABLE skills ADD COLUMN load_mode TEXT NOT NULL DEFAULT 'always'");
    }
  } catch (err) {
    console.error("[db] skills migration failed:", err);
  }

  // image_library_assets predates the unified media library and folder tree;
  // add kind ('image' | 'video' | 'file') and folder_id on older DBs (PRAGMA-guarded).
  try {
    sqlite.exec(`
      CREATE TABLE IF NOT EXISTS library_folders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        parent_id INTEGER REFERENCES library_folders(id) ON DELETE SET NULL,
        created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
      );
      CREATE INDEX IF NOT EXISTS idx_library_folders_parent ON library_folders(parent_id);
    `);
    const cols = sqlite
      .prepare("PRAGMA table_info(image_library_assets)")
      .all() as Array<{ name: string }>;
    if (cols.length > 0 && !cols.find((c) => c.name === "kind")) {
      sqlite.exec(
        "ALTER TABLE image_library_assets ADD COLUMN kind TEXT NOT NULL DEFAULT 'image'",
      );
    }
    if (cols.length > 0 && !cols.find((c) => c.name === "folder_id")) {
      sqlite.exec(
        "ALTER TABLE image_library_assets ADD COLUMN folder_id INTEGER REFERENCES library_folders(id) ON DELETE SET NULL",
      );
    }
    if (cols.length > 0) {
      sqlite.exec(
        "CREATE INDEX IF NOT EXISTS idx_image_library_assets_folder ON image_library_assets(folder_id)",
      );
    }
  } catch (err) {
    console.error("[db] image_library_assets migration failed:", err);
  }

  try {
    const cols = sqlite
      .prepare("PRAGMA table_info(carousel_slides)")
      .all() as Array<{ name: string }>;
    if (cols.length > 0 && !cols.find((c) => c.name === "slot_key")) {
      sqlite.exec(
        "ALTER TABLE carousel_slides ADD COLUMN slot_key TEXT NOT NULL DEFAULT 'default'",
      );
      sqlite.exec(`
        UPDATE carousel_slides
        SET slot_key = COALESCE(
          (
            SELECT template_id FROM carousel_slides AS cs
            WHERE cs.carousel_set_id = carousel_slides.carousel_set_id
            ORDER BY slide_order ASC, id ASC
            LIMIT 1
          ),
          'default'
        )
        WHERE slot_key = 'default';
      `);
    }
  } catch (err) {
    console.error("[db] carousel_slides slot_key migration failed:", err);
  }

  try {
    const cols = sqlite
      .prepare("PRAGMA table_info(video_projects)")
      .all() as Array<{ name: string }>;
    if (!cols.find((c) => c.name === "plan_json")) {
      sqlite.exec("ALTER TABLE video_projects ADD COLUMN plan_json TEXT");
    }
    if (!cols.find((c) => c.name === "output_filename")) {
      sqlite.exec("ALTER TABLE video_projects ADD COLUMN output_filename TEXT");
    }
    if (!cols.find((c) => c.name === "caption_font")) {
      sqlite.exec(
        "ALTER TABLE video_projects ADD COLUMN caption_font TEXT NOT NULL DEFAULT 'Arial Black'",
      );
    }
    if (!cols.find((c) => c.name === "music_filename")) {
      sqlite.exec("ALTER TABLE video_projects ADD COLUMN music_filename TEXT");
    }
    if (!cols.find((c) => c.name === "music_volume")) {
      sqlite.exec(
        "ALTER TABLE video_projects ADD COLUMN music_volume REAL NOT NULL DEFAULT 0.2",
      );
    }
    if (!cols.find((c) => c.name === "auto_trim_silence")) {
      sqlite.exec(
        "ALTER TABLE video_projects ADD COLUMN auto_trim_silence INTEGER NOT NULL DEFAULT 0",
      );
    }
    if (!cols.find((c) => c.name === "show_intro_outro")) {
      sqlite.exec(
        "ALTER TABLE video_projects ADD COLUMN show_intro_outro INTEGER NOT NULL DEFAULT 0",
      );
    }
    if (!cols.find((c) => c.name === "intro_duration_sec")) {
      sqlite.exec(
        "ALTER TABLE video_projects ADD COLUMN intro_duration_sec REAL NOT NULL DEFAULT 1.6",
      );
    }
    if (!cols.find((c) => c.name === "timeline_json")) {
      sqlite.exec("ALTER TABLE video_projects ADD COLUMN timeline_json TEXT");
    }
    if (!cols.find((c) => c.name === "edit_config_json")) {
      sqlite.exec("ALTER TABLE video_projects ADD COLUMN edit_config_json TEXT");
    }
    if (!cols.find((c) => c.name === "generation_stage")) {
      sqlite.exec("ALTER TABLE video_projects ADD COLUMN generation_stage TEXT");
    }
  } catch (err) {
    console.error("[db] video_projects render-cols migration failed:", err);
  }

  // Venue-neutral: service capacity (1 = 1:1, >1 = class).
  try {
    const cols = sqlite
      .prepare("PRAGMA table_info(therapies)")
      .all() as Array<{ name: string }>;
    if (!cols.find((c) => c.name === "capacity")) {
      sqlite.exec(
        "ALTER TABLE therapies ADD COLUMN capacity INTEGER NOT NULL DEFAULT 1",
      );
    }
  } catch (err) {
    console.error("[db] therapies capacity migration failed:", err);
  }

  // Staff rota: who a treatment needs ("whole" or "setup"). Seeded once by
  // migration 0012-seed-therapy-staffing.
  try {
    const cols = sqlite
      .prepare("PRAGMA table_info(therapies)")
      .all() as Array<{ name: string }>;
    if (!cols.find((c) => c.name === "staffing")) {
      sqlite.exec("ALTER TABLE therapies ADD COLUMN staffing TEXT NOT NULL DEFAULT 'whole'");
    }
  } catch (err) {
    console.error("[db] therapies staffing migration failed:", err);
  }

  // Per-treatment booking pattern (lib/scheduling/slotPattern): start grid and
  // own gap after a booking. Nullable, no backfill: null = today's behaviour.
  try {
    const cols = sqlite
      .prepare("PRAGMA table_info(therapies)")
      .all() as Array<{ name: string }>;
    for (const col of ["slot_interval_minutes", "slot_offset_minutes", "buffer_minutes"]) {
      if (!cols.find((c) => c.name === col)) sqlite.exec(`ALTER TABLE therapies ADD COLUMN ${col} INTEGER`);
    }
  } catch (err) {
    console.error("[db] therapies slot pattern migration failed:", err);
  }

  // Daily treatment limits (schema.ts dayLimits, lib/scheduling/dayLimits).
  // Additive; idempotent. No rows = no limits: today's behaviour.
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS day_limits (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      weekday          INTEGER,
      date             TEXT,
      therapy_ids_json TEXT NOT NULL DEFAULT '[]',
      max_bookings     INTEGER NOT NULL,
      created_at       INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
  `);

  // WhatsApp bridge: provider id + delivery status on lead_messages.
  try {
    const cols = sqlite
      .prepare("PRAGMA table_info(lead_messages)")
      .all() as Array<{ name: string }>;
    if (!cols.find((c) => c.name === "provider_message_id")) {
      sqlite.exec(
        "ALTER TABLE lead_messages ADD COLUMN provider_message_id TEXT",
      );
    }
    if (!cols.find((c) => c.name === "status")) {
      sqlite.exec("ALTER TABLE lead_messages ADD COLUMN status TEXT");
    }
  } catch (err) {
    console.error("[db] lead_messages whatsapp-cols migration failed:", err);
  }

  // Adonis conversations, held on the server (schema.ts agentConversations,
  // lib/agents/conversation.ts): the server runs every turn and carries on
  // after approvals, so nothing depends on the chat page staying open.
  // Additive; idempotent.
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS agent_conversations (
      id              TEXT PRIMARY KEY,
      user_id         INTEGER NOT NULL,
      agent_key       TEXT NOT NULL,
      title           TEXT NOT NULL DEFAULT 'New chat',
      messages        TEXT NOT NULL DEFAULT '[]',
      campaign_events TEXT NOT NULL DEFAULT '[]',
      status          TEXT NOT NULL DEFAULT 'idle',
      building        INTEGER NOT NULL DEFAULT 0,
      campaign_id     INTEGER,
      stop_requested  INTEGER NOT NULL DEFAULT 0,
      created_at      INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at      INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_agent_conversations_user ON agent_conversations(user_id, agent_key, updated_at);
  `);

  // Daily follower snapshots for the Social dashboard (schema.ts socialFollowersDaily).
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS social_followers_daily (
      day TEXT NOT NULL,
      channel TEXT NOT NULL,
      followers INTEGER NOT NULL,
      PRIMARY KEY (day, channel)
    );
  `);

  // Meta ad campaigns from the ads manager (schema.ts adCampaigns). Additive.
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS ad_campaigns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ad_account_id TEXT NOT NULL,
      page_id TEXT,
      name TEXT NOT NULL,
      objective TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      spec TEXT NOT NULL,
      meta_ids TEXT,
      error TEXT,
      insights TEXT,
      insights_at INTEGER,
      launched_at INTEGER,
      created_by TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_ad_campaigns_status ON ad_campaigns(status);
  `);

  // Messenger / Instagram DM senders -> the lead or client they thread under
  // (schema.ts socialContacts). Additive; idempotent.
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS social_contacts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel TEXT NOT NULL,
      external_id TEXT NOT NULL,
      page_id TEXT NOT NULL,
      owner_type TEXT NOT NULL,
      owner_id INTEGER NOT NULL,
      name TEXT,
      username TEXT,
      last_inbound_at INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_social_contacts_external ON social_contacts(channel, external_id, page_id);
    CREATE INDEX IF NOT EXISTS idx_social_contacts_owner ON social_contacts(owner_type, owner_id);
  `);

  // Conversation messages for clients (mirrors lead_messages).
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS client_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      direction TEXT NOT NULL,
      channel TEXT,
      content TEXT NOT NULL,
      ai_generated INTEGER NOT NULL DEFAULT 0,
      provider_message_id TEXT,
      status TEXT,
      sent_at INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_client_messages_client ON client_messages(client_id);
  `);

  // AI inbox: tag vocabulary + conversation tag links.
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS tags (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      label TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      color TEXT,
      is_core INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE TABLE IF NOT EXISTS conversation_tags (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_type TEXT NOT NULL,
      owner_id INTEGER NOT NULL,
      tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
      added_by TEXT NOT NULL DEFAULT 'ai',
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      UNIQUE(owner_type, owner_id, tag_id)
    );
    CREATE INDEX IF NOT EXISTS idx_conversation_tags_owner ON conversation_tags(owner_type, owner_id);
  `);

  // AI inbox: triage columns on both message tables (added once; PRAGMA-guarded).
  for (const table of ["lead_messages", "client_messages"]) {
    try {
      const cols = sqlite
        .prepare(`PRAGMA table_info(${table})`)
        .all() as Array<{ name: string }>;
      const addCol = (name: string, ddl: string) => {
        if (cols.length > 0 && !cols.find((c) => c.name === name)) {
          sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
        }
      };
      addCol("ai_category", "ai_category TEXT");
      addCol("ai_priority", "ai_priority TEXT");
      addCol("ai_summary", "ai_summary TEXT");
      addCol("ai_confidence", "ai_confidence REAL");
      addCol("ai_sensitive", "ai_sensitive INTEGER");
      addCol("ai_triaged_at", "ai_triaged_at INTEGER");
      addCol(
        "auto_reply_status",
        "auto_reply_status TEXT NOT NULL DEFAULT 'none'",
      );
      addCol("ai_suggested_reply", "ai_suggested_reply TEXT");
      // Inbox photos/attachments (JSON array, lib/inbox/mediaModel).
      addCol("media", "media TEXT");
    } catch (err) {
      console.error(`[db] ${table} triage-cols migration failed:`, err);
    }
  }

  // Dashboard status_dates recorder: when appointments were cancelled and
  // memberships ended. Must exist before the 0010 backfill migration runs.
  for (const [table, defs] of [
    ["appointments", [["cancelled_at", "cancelled_at INTEGER"], ["cancelled_at_approx", "cancelled_at_approx INTEGER NOT NULL DEFAULT 0"]]],
    ["client_memberships", [["ended_at", "ended_at INTEGER"]]],
  ] as Array<[string, Array<[string, string]>]>) {
    try {
      const cols = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
      for (const [name, ddl] of defs) {
        if (cols.length > 0 && !cols.find((c) => c.name === name)) {
          sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
        }
      }
    } catch (err) {
      console.error(`[tenant] ${table} status-date columns`, err);
    }
  }

  // Venue-neutral: plan type + recurring fields on packages and templates.
  for (const table of ["packages", "package_templates"]) {
    try {
      const cols = sqlite
        .prepare(`PRAGMA table_info(${table})`)
        .all() as Array<{ name: string }>;
      if (!cols.find((c) => c.name === "plan_type")) {
        sqlite.exec(
          `ALTER TABLE ${table} ADD COLUMN plan_type TEXT NOT NULL DEFAULT 'prepaid_sessions'`,
        );
      }
      if (!cols.find((c) => c.name === "billing_interval_months")) {
        sqlite.exec(
          `ALTER TABLE ${table} ADD COLUMN billing_interval_months INTEGER`,
        );
      }
      if (!cols.find((c) => c.name === "recurring_price_eur")) {
        sqlite.exec(`ALTER TABLE ${table} ADD COLUMN recurring_price_eur REAL`);
      }
    } catch (err) {
      console.error(`[db] ${table} plan-cols migration failed:`, err);
    }
  }

  // CMS: blog_posts gains site scoping, slug/SEO, and a publish lifecycle.
  // publish_state is SEPARATE from the existing generation `status`
  // (generating|ready|failed) that runBlogGeneration writes — do not overload it.
  try {
    const cols = sqlite
      .prepare("PRAGMA table_info(blog_posts)")
      .all() as Array<{ name: string }>;
    const addCol = (name: string, ddl: string) => {
      if (cols.length > 0 && !cols.find((c) => c.name === name)) {
        sqlite.exec(`ALTER TABLE blog_posts ADD COLUMN ${ddl}`);
      }
    };
    addCol("site_id", "site_id INTEGER REFERENCES sites(id) ON DELETE CASCADE");
    addCol("slug", "slug TEXT");
    addCol("excerpt", "excerpt TEXT");
    addCol("cover_image_url", "cover_image_url TEXT");
    addCol("cover_aspect", "cover_aspect TEXT");
    addCol("cover_position", "cover_position TEXT");
    addCol("seo_title", "seo_title TEXT");
    addCol("seo_description", "seo_description TEXT");
    addCol(
      "og_image_asset_id",
      "og_image_asset_id INTEGER REFERENCES media_assets(id) ON DELETE SET NULL",
    );
    addCol("publish_state", "publish_state TEXT NOT NULL DEFAULT 'draft'");
    addCol("published_at", "published_at INTEGER");
    addCol("scheduled_for", "scheduled_for INTEGER");
    sqlite.exec(
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_blog_posts_site_slug ON blog_posts(site_id, slug)",
    );
    sqlite.exec(
      "CREATE INDEX IF NOT EXISTS idx_blog_posts_site_status ON blog_posts(site_id, publish_state, published_at)",
    );
  } catch (err) {
    console.error("[db] blog_posts cms-cols migration failed:", err);
  }

  // Email marketing (Task 2 — contacts + suppressions + CSV import; Task 1
  // built the money side, lib/email/credits.ts). `contacts` is the tenant's
  // mailing list; `suppressions` is a hard do-not-email gate (unsubscribe/
  // bounce/complaint/manual) that import — and later, sending — must always
  // consult. Both keyed by lower(email) so case-insensitive matches can't
  // create duplicate rows. Drizzle mirror in schema.ts — same index names,
  // kept in sync.
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS contacts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL,
      name TEXT, phone TEXT,
      tags TEXT,                       -- JSON string[]
      status TEXT NOT NULL DEFAULT 'subscribed', -- subscribed|unsubscribed|bounced|complained|cleaned
      source TEXT,
      subscribed_at INTEGER, unsubscribed_at INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_contacts_email ON contacts(lower(email));
    CREATE INDEX IF NOT EXISTS idx_contacts_status ON contacts(status);

    CREATE TABLE IF NOT EXISTS suppressions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL,
      reason TEXT NOT NULL,            -- unsubscribe|bounce|complaint|manual
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_suppressions_email ON suppressions(lower(email));
  `);

  // Email marketing (Task 3 — CampaignSender adapter + Mailgun + sending-
  // domain connect; see lib/marketing/sender/ + lib/marketing/domains.ts).
  // One row = the tenant's one active sending domain — "one per tenant" is
  // enforced at the application layer (domains.ts's connectDomain: update-
  // if-exists, else insert), not a DB constraint: this table has no
  // tenant_id column at all (it lives inside the tenant's OWN db file, so
  // the file itself is already the tenant scope, unlike the control-plane
  // gmail_connections/imap_connections tables). Drizzle mirror in
  // schema.ts — same shape, kept in sync.
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS sending_domains (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      domain TEXT NOT NULL,
      mailgun_domain_id TEXT,
      state TEXT NOT NULL DEFAULT 'unverified', -- unverified|verified|failed
      dns_records TEXT,                          -- JSON {type,name,value}[]
      verified_at INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
  `);

  // Email marketing (Task 4 — campaign model + builder + AI draft; see
  // lib/marketing/campaigns.ts + lib/ai/draftCampaign.ts). email_campaigns is
  // one row per campaign; body_html stores the RAW body (plain text/light
  // markup) — the later throttled-send task (Task 5+) is what wraps it via
  // textToParagraphs -> renderEmailShell at send time, so it stays editable
  // here. `cursor` is that later task's resume offset and `stats` its JSON
  // counts blob — both inert until then. Draft-only editing is enforced at
  // the application layer (campaigns.ts's updateCampaign), not a DB
  // constraint. campaign_sends is the per-recipient send record that same
  // later task will populate; provider_message_id is how Task 7's webhook
  // resolves an inbound Mailgun event back to a row (hence the index).
  // Neither table declares a foreign key on campaign_id/contact_id/
  // created_by — kept verbatim to the brief's DDL rather than "fixing" it
  // (created_by points at a control-plane users.id, which can't be a real
  // FK from this tenant-plane file anyway; same "follow the literal DDL"
  // precedent Task 1 documented for its own ledger tables). Drizzle mirror
  // in schema.ts — same shape + index names, kept in sync.
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS email_campaigns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL, subject TEXT NOT NULL, preheader TEXT,
      from_name TEXT NOT NULL, from_email TEXT NOT NULL,
      body_html TEXT NOT NULL,
      audience TEXT NOT NULL,           -- JSON {kind:'all_subscribed'} | {kind:'tag', tag:'...'}
      status TEXT NOT NULL DEFAULT 'draft', -- draft|sending|sent|paused|failed
      cursor INTEGER NOT NULL DEFAULT 0, -- resume offset for throttled send
      stats TEXT,                        -- JSON counts
      scheduled_at INTEGER, sent_at INTEGER,
      created_by INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE TABLE IF NOT EXISTS campaign_sends (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campaign_id INTEGER NOT NULL, contact_id INTEGER, email TEXT NOT NULL,
      provider_message_id TEXT,
      status TEXT NOT NULL DEFAULT 'queued', -- queued|sent|delivered|bounced|complained|opened|clicked|unsubscribed|failed
      error TEXT, updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_campaign_sends_campaign ON campaign_sends(campaign_id);
    CREATE INDEX IF NOT EXISTS idx_campaign_sends_msgid ON campaign_sends(provider_message_id);
    -- Review fix (Task 5): guards against a racing double-send (two
    -- overlapping runCampaignSend invocations) writing two campaign_sends
    -- rows — and so double-charging — for the same recipient. send.ts's
    -- insert uses onConflictDoNothing() against this. Same index name as
    -- schema.ts's Drizzle mirror — kept in sync.
    CREATE UNIQUE INDEX IF NOT EXISTS idx_campaign_sends_unique ON campaign_sends(campaign_id, contact_id);
  `);

  // Market Research P1 (Task 4 — competitor watchlist + weekly metrics +
  // review sample + change feed; see lib/research/store.ts). `competitors`
  // is tenant-wide for now (site_id reserved, always null in P1 — multi-site
  // scoping is a later task). `place_id` is unique per tenant so a refresh
  // upserts the same row instead of duplicating it (store.ts's
  // upsertCompetitor). The three detail tables hang off competitors.id by
  // plain integer, no enforced FK — same "follow the literal DDL" precedent
  // as campaign_sends/email_campaigns above. Timestamp columns are ISO TEXT
  // (not this function's usual integer ms) to match the research module's
  // own convention (places.ts's ReviewLite.publishedAt is Google's raw ISO
  // string) — see schema.ts's Drizzle mirror for the full rationale. Ratings
  // are `rating_milli` (rating * 1000, INTEGER) so they sort/compare exactly
  // instead of drifting through float rounding. Drizzle mirror in
  // schema.ts — same shape + index names, kept in sync.
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS competitors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      site_id INTEGER,
      place_id TEXT NOT NULL,
      name TEXT NOT NULL,
      address TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      distance_km REAL NOT NULL,
      source TEXT NOT NULL DEFAULT 'google',
      tracked INTEGER NOT NULL DEFAULT 1,
      muted INTEGER NOT NULL DEFAULT 0,
      themes_json TEXT,
      themes_at TEXT,
      added_by TEXT NOT NULL DEFAULT 'auto',
      first_seen_at TEXT NOT NULL,
      last_refreshed_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_competitors_place_id ON competitors(place_id);
    CREATE INDEX IF NOT EXISTS idx_competitors_distance ON competitors(distance_km);

    CREATE TABLE IF NOT EXISTS competitor_metrics (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      competitor_id INTEGER NOT NULL,
      captured_at TEXT NOT NULL,
      rating_milli INTEGER,
      review_count INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_competitor_metrics_competitor ON competitor_metrics(competitor_id, captured_at);

    CREATE TABLE IF NOT EXISTS competitor_reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      competitor_id INTEGER NOT NULL,
      external_review_id TEXT NOT NULL,
      author TEXT NOT NULL,
      rating_milli INTEGER,
      text TEXT NOT NULL,
      published_at TEXT,
      captured_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_competitor_reviews_competitor ON competitor_reviews(competitor_id);

    CREATE TABLE IF NOT EXISTS competitor_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      competitor_id INTEGER,
      type TEXT NOT NULL,
      summary TEXT NOT NULL,
      detail_json TEXT,
      occurred_at TEXT NOT NULL,
      seen INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_competitor_events_occurred ON competitor_events(occurred_at);
    CREATE INDEX IF NOT EXISTS idx_competitor_events_seen ON competitor_events(seen);
  `);

  // Market Research P1.1: `is_self` flags the tenant's OWN gym among its
  // discovered competitors (see lib/research/discovery.ts's isSameBusiness)
  // so it can be excluded from competitor ranking/highlights and shown
  // separately as a "Your gym" reference. Column-add migration, PRAGMA-
  // guarded + idempotent like every other one in this function — runs once;
  // a rerun sees the column already there and no-ops. Drizzle mirror in
  // schema.ts.
  try {
    const cols = sqlite.prepare("PRAGMA table_info(competitors)").all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === "is_self")) {
      sqlite.exec("ALTER TABLE competitors ADD COLUMN is_self INTEGER NOT NULL DEFAULT 0");
    }
  } catch (err) {
    console.error("[db] competitors is_self migration failed:", err);
  }

  // Market Research P2 (Task 3 — competitor ads; see lib/research/store.ts's
  // upsertAd/listAds/activeAdIds/markAdsStopped). `ad_id` (Meta's
  // ads_archive id) is unique PER COMPETITOR — the composite unique index
  // below, not a unique column on ad_id alone — so a refresh upserts the
  // same row instead of duplicating it. No enforced FK on competitor_id,
  // same "follow the literal DDL" precedent as the P1 tables above.
  // Timestamp columns are ISO TEXT to match the P1 research tables'
  // convention. Drizzle mirror in schema.ts — same shape + index names, kept
  // in sync.
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS competitor_ads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      competitor_id INTEGER NOT NULL,
      ad_id TEXT NOT NULL,
      bodies TEXT NOT NULL DEFAULT '[]',
      link_title TEXT,
      link_caption TEXT,
      platforms TEXT NOT NULL DEFAULT '[]',
      snapshot_url TEXT NOT NULL,
      started_at TEXT,
      stopped_at TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      image_url TEXT,
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_competitor_ads_competitor_ad ON competitor_ads(competitor_id, ad_id);
    CREATE INDEX IF NOT EXISTS idx_competitor_ads_competitor ON competitor_ads(competitor_id);
    CREATE TABLE IF NOT EXISTS dashboards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      name TEXT NOT NULL,
      preset_key TEXT,
      position INTEGER NOT NULL,
      range TEXT NOT NULL DEFAULT '30d',
      widgets TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_dashboards_user ON dashboards(user_id, position);
    CREATE TABLE IF NOT EXISTS lead_stage_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead_id INTEGER NOT NULL,
      pipeline_id INTEGER NOT NULL,
      from_stage_id INTEGER,
      to_stage_id INTEGER NOT NULL,
      actor TEXT NOT NULL,
      at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_lead_stage_events_pipeline ON lead_stage_events(pipeline_id, at);
    CREATE INDEX IF NOT EXISTS idx_lead_stage_events_lead ON lead_stage_events(lead_id, at);
    CREATE TABLE IF NOT EXISTS email_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campaign_id INTEGER NOT NULL,
      send_id INTEGER,
      contact_id INTEGER,
      event TEXT NOT NULL,
      url TEXT,
      provider_event_id TEXT,
      at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_email_events_campaign ON email_events(campaign_id, at);
    CREATE INDEX IF NOT EXISTS idx_email_events_event ON email_events(event, at);
    CREATE TABLE IF NOT EXISTS site_page_views_daily (
      site_id INTEGER NOT NULL,
      day TEXT NOT NULL,
      path TEXT NOT NULL,
      referrer_domain TEXT NOT NULL DEFAULT '',
      utm_source TEXT NOT NULL DEFAULT '',
      views INTEGER NOT NULL DEFAULT 0,
      uniques INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (site_id, day, path, referrer_domain, utm_source)
    );
    CREATE TABLE IF NOT EXISTS site_visitors_daily (
      site_id INTEGER NOT NULL,
      day TEXT NOT NULL,
      uniques INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (site_id, day)
    );
    CREATE TABLE IF NOT EXISTS site_visitor_hashes (
      day TEXT NOT NULL,
      site_id INTEGER NOT NULL,
      path TEXT NOT NULL,
      hash TEXT NOT NULL,
      PRIMARY KEY (day, site_id, path, hash)
    );
  `);

  // Market Research P2 (Task 3, for Task 5): `ad_angle_json`/`ad_angle_at`
  // cache the AI-derived ad-angle summary on the owning competitor row —
  // same role as themes_json/themes_at above, for ads instead of reviews.
  // Column-add migration, PRAGMA-guarded + idempotent like is_self above;
  // runs once, a rerun sees both columns already there and no-ops. Drizzle
  // mirror in schema.ts.
  try {
    const cols = sqlite.prepare("PRAGMA table_info(competitors)").all() as Array<{ name: string }>;
    const colNames = new Set(cols.map((c) => c.name));
    if (!colNames.has("ad_angle_json")) {
      sqlite.exec("ALTER TABLE competitors ADD COLUMN ad_angle_json TEXT");
    }
    if (!colNames.has("ad_angle_at")) {
      sqlite.exec("ALTER TABLE competitors ADD COLUMN ad_angle_at TEXT");
    }
  } catch (err) {
    console.error("[db] competitors ad_angle migration failed:", err);
  }

  // Advertiser-page-match fix: `page_name`/`page_id` on competitor_ads are
  // the advertiser Meta actually attributes each ad to (ads_archive's
  // page_name/page_id fields) — see lib/research/adPageMatch.ts's module doc
  // for the bug this closes (search_terms matches ad COPY, not the
  // advertiser, so an unrelated business's ad could ride along on a shared
  // word). Column-add migration, PRAGMA-guarded + idempotent like is_self/
  // ad_angle_json above; runs once, a rerun sees both columns already there
  // and no-ops. Additive + nullable: a pre-existing competitor_ads row
  // (written before this migration ran) reads back with page_name/page_id
  // NULL, which lib/research/store.ts's toStoredAd defaults to "" — it just
  // won't pass adPageMatchesCompetitor's filter until the next rescan
  // re-upserts it with a real page_name, same as any other stale cache would
  // be. Drizzle mirror in schema.ts.
  try {
    const cols = sqlite.prepare("PRAGMA table_info(competitor_ads)").all() as Array<{ name: string }>;
    const colNames = new Set(cols.map((c) => c.name));
    if (!colNames.has("page_name")) {
      sqlite.exec("ALTER TABLE competitor_ads ADD COLUMN page_name TEXT");
      // One-time cleanup: every competitor_ads row that existed BEFORE this
      // column was added predates the advertiser-page-match filter, i.e. was
      // stored by the old search_terms-matches-ad-COPY path that let unrelated
      // advertisers' ads ride along (the Fitbit/Garmin/Taekwon-Do false
      // positives). They all read back with page_name NULL and would otherwise
      // linger (as dimmed "stopped" ads after the next rescan diffs them out).
      // Purge them so the gallery, the "Advertising" pill count, and the AI
      // ad-angle all rebuild clean from the next rescan — competitor_ads is
      // refetchable cache (a free Ad Library re-fetch repopulates it, now
      // page-matched). No incoming FK references this table, so this is safe.
      // Guarded by the page_name-absence check, so it runs exactly once.
      sqlite.exec("DELETE FROM competitor_ads WHERE page_name IS NULL");
    }
    if (!colNames.has("page_id")) {
      sqlite.exec("ALTER TABLE competitor_ads ADD COLUMN page_id TEXT");
    }
  } catch (err) {
    console.error("[db] competitor_ads page_name/page_id migration failed:", err);
  }

  // Exact Page-ID ad matching (Task 1): `facebook_page_id`/`facebook_page_name`
  // on `competitors` let an operator link a competitor to a specific Meta
  // Page (Task 2's admin UI sets these via lib/research/store.ts's
  // setCompetitorFacebookPage/clearCompetitorFacebookPage). When set,
  // refresh.ts fetches that competitor's ads via searchCompetitorAdsByPageId
  // (search_page_ids — exact, no name-text matching) instead of the
  // search_terms + adPageMatchesCompetitor filter path. Column-add
  // migration, PRAGMA-guarded + idempotent like is_self/ad_angle_json
  // above; runs once, a rerun sees both columns already there and no-ops.
  // Additive + nullable: every pre-existing competitor reads back
  // NULL/NULL (unlinked) and behaves exactly as it did before this task.
  // Drizzle mirror in schema.ts.
  try {
    const cols = sqlite.prepare("PRAGMA table_info(competitors)").all() as Array<{ name: string }>;
    const colNames = new Set(cols.map((c) => c.name));
    if (!colNames.has("facebook_page_id")) {
      sqlite.exec("ALTER TABLE competitors ADD COLUMN facebook_page_id TEXT");
    }
    if (!colNames.has("facebook_page_name")) {
      sqlite.exec("ALTER TABLE competitors ADD COLUMN facebook_page_name TEXT");
    }
  } catch (err) {
    console.error("[db] competitors facebook_page migration failed:", err);
  }

  // Batch 6b (improvement-plan-2026-08.md Theme E1): tracking table for the
  // versioned migration runner (./migrations) — separate from everything
  // above, which is the additive bootstrap. Created here too (in addition to
  // runMigrations() creating it defensively) so it exists alongside every
  // other tenant table from the very first open, even before the first
  // runMigrations() call.
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      applied_at INTEGER NOT NULL
    );
  `);

  // Ads made in Content Studio (lib/ads/creatives). An image ad's versions
  // are carousel_sets rows pointing back here (ad_creative_id); a video ad
  // points at its video project. Drizzle mirror in schema.ts.
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS ad_creatives (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'image',
      brief TEXT NOT NULL DEFAULT '{}',
      status TEXT,
      stage TEXT,
      error TEXT,
      started_at INTEGER,
      video_project_id INTEGER,
      copy TEXT,
      video_outputs TEXT,
      saved_at INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
  `);
  // Added after the table first shipped (video ads): the ad text for a video
  // ad, and its rendered files per size.
  try {
    const adCols = sqlite.prepare("PRAGMA table_info(ad_creatives)").all() as Array<{ name: string }>;
    if (!adCols.some((c) => c.name === "copy")) sqlite.exec("ALTER TABLE ad_creatives ADD COLUMN copy TEXT");
    if (!adCols.some((c) => c.name === "video_outputs")) sqlite.exec("ALTER TABLE ad_creatives ADD COLUMN video_outputs TEXT");
    // When the operator kept it in the ad library; null means not saved.
    if (!adCols.some((c) => c.name === "saved_at")) sqlite.exec("ALTER TABLE ad_creatives ADD COLUMN saved_at INTEGER");
  } catch (err) {
    console.error("[db] ad_creatives columns failed:", err);
  }

  // Google reviews synced from the Business Profile (lib/google/business).
  // Drizzle mirror in schema.ts.
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS google_reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      review_name TEXT NOT NULL UNIQUE,
      reviewer TEXT NOT NULL,
      photo_url TEXT,
      rating INTEGER NOT NULL,
      comment TEXT NOT NULL DEFAULT '',
      reviewed_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      reply TEXT,
      replied_at INTEGER,
      is_read INTEGER NOT NULL DEFAULT 0,
      synced_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_google_reviews_updated ON google_reviews(updated_at);
  `);

  // Body-composition scans (InBody) and each client's InBody identity +
  // consent to see them in the client app (lib/inbody). Drizzle mirror in
  // schema.ts. measured_at is unique: the gym's scanner cannot take two
  // scans in the same second, and it lets the webhook, the hourly pull and a
  // CSV import of the same scan land on one row.
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS body_scans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
      measured_at INTEGER NOT NULL UNIQUE,
      source TEXT NOT NULL DEFAULT 'inbody',
      inbody_user_id TEXT,
      phone TEXT,
      name TEXT,
      equipment TEXT,
      match_status TEXT NOT NULL DEFAULT 'unmatched',
      result_status TEXT NOT NULL DEFAULT 'pending',
      metrics_json TEXT NOT NULL DEFAULT '{}',
      raw_json TEXT,
      error TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_body_scans_client ON body_scans(client_id, measured_at);
    CREATE INDEX IF NOT EXISTS idx_body_scans_match ON body_scans(match_status);
    CREATE TABLE IF NOT EXISTS body_scan_profiles (
      client_id INTEGER PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
      inbody_user_id TEXT,
      consent_at INTEGER,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_body_scan_profiles_inbody ON body_scan_profiles(inbody_user_id);
  `);

  // Workout log: a member works through one programme day in the app. The
  // session snapshots the day's exercises (so a later programme edit never
  // rewrites history); exercise_key follows a lift across programmes. The day
  // is kept by position: saveProgram re-creates day rows on every save (kept
  // days keep their ids) and moves these positions with their days.
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS workout_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      program_id INTEGER REFERENCES workout_programs(id) ON DELETE SET NULL,
      day_position INTEGER NOT NULL DEFAULT 0,
      program_title TEXT NOT NULL,
      day_name TEXT NOT NULL,
      started_at INTEGER NOT NULL,
      finished_at INTEGER,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_workout_sessions_client ON workout_sessions(client_id, started_at);
    CREATE TABLE IF NOT EXISTS workout_session_exercises (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL REFERENCES workout_sessions(id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      section TEXT NOT NULL DEFAULT 'workout',
      exercise_key TEXT NOT NULL,
      name TEXT NOT NULL,
      target_sets INTEGER NOT NULL,
      target_reps TEXT,
      rest_seconds INTEGER NOT NULL DEFAULT 0,
      notes TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_wse_session ON workout_session_exercises(session_id);
    CREATE INDEX IF NOT EXISTS idx_wse_key ON workout_session_exercises(exercise_key);
    CREATE TABLE IF NOT EXISTS workout_set_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_exercise_id INTEGER NOT NULL REFERENCES workout_session_exercises(id) ON DELETE CASCADE,
      set_number INTEGER NOT NULL,
      weight_kg REAL,
      reps INTEGER,
      done INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_wsl_exercise ON workout_set_logs(session_exercise_id, set_number);
    CREATE TABLE IF NOT EXISTS offers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campaign_id INTEGER REFERENCES campaigns(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      description TEXT,
      price_cents INTEGER NOT NULL,
      compare_at_cents INTEGER,
      currency TEXT NOT NULL DEFAULT 'eur',
      items_json TEXT NOT NULL DEFAULT '[]',
      quantity_limit INTEGER,
      sale_starts_at INTEGER,
      sale_ends_at INTEGER,
      use_by_date TEXT NOT NULL,
      use_within_days INTEGER,
      terms TEXT,
      is_active INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_offers_campaign ON offers(campaign_id);
    CREATE TABLE IF NOT EXISTS offer_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      offer_id INTEGER NOT NULL REFERENCES offers(id) ON DELETE CASCADE,
      stripe_session_id TEXT UNIQUE,
      stripe_account_id TEXT NOT NULL,
      payment_intent_id TEXT,
      amount_cents INTEGER NOT NULL,
      currency TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      email TEXT,
      name TEXT,
      phone TEXT,
      client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
      package_ids_json TEXT,
      created_at INTEGER NOT NULL,
      paid_at INTEGER,
      refunded_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_offer_orders_offer ON offer_orders(offer_id, status);
    CREATE INDEX IF NOT EXISTS idx_offer_orders_pi ON offer_orders(payment_intent_id);
    CREATE TABLE IF NOT EXISTS training_plans (
      client_id INTEGER PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
      program_id INTEGER REFERENCES workout_programs(id) ON DELETE SET NULL,
      weekdays TEXT NOT NULL DEFAULT '',
      updated_at INTEGER NOT NULL
    );
  `);

  // Meals a client logs in their app from a photo, a label or by hand
  // (lib/meals.ts). Additive; idempotent.
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS meal_logs (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id   INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      day         TEXT NOT NULL,
      logged_at   INTEGER NOT NULL,
      name        TEXT NOT NULL,
      items_json  TEXT NOT NULL DEFAULT '[]',
      calories    REAL NOT NULL DEFAULT 0,
      protein     REAL NOT NULL DEFAULT 0,
      carbs       REAL NOT NULL DEFAULT 0,
      fat         REAL NOT NULL DEFAULT 0,
      kind        TEXT NOT NULL DEFAULT 'meal',
      servings    REAL NOT NULL DEFAULT 1,
      confidence  TEXT,
      notes       TEXT,
      photo       TEXT,
      created_at  INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at  INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_meal_logs_client_day ON meal_logs(client_id, day);
  `);

  // The goal a client picked from their InBody scan in the app (lib/goals.ts):
  // drop body fat, maintain or build muscle, and how many days they train.
  // The target itself is worked out from their latest scan each time, so a
  // new scan moves it. Additive; idempotent.
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS client_goals (
      client_id  INTEGER PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
      goal       TEXT NOT NULL,
      activity   TEXT NOT NULL DEFAULT 'moderate',
      set_at     INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS client_agreements (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id   INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      doc_key     TEXT NOT NULL,
      title       TEXT NOT NULL,
      version     TEXT NOT NULL,
      body        TEXT NOT NULL,
      accepted_at INTEGER NOT NULL,
      ip          TEXT,
      user_agent  TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_client_agreements_client ON client_agreements(client_id, doc_key);
    CREATE TABLE IF NOT EXISTS client_consents (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id   INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      channel     TEXT NOT NULL,
      granted     INTEGER NOT NULL,
      statement   TEXT NOT NULL,
      source      TEXT NOT NULL,
      at          INTEGER NOT NULL,
      ip          TEXT,
      user_agent  TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_client_consents_client ON client_consents(client_id, channel, at);
    CREATE TABLE IF NOT EXISTS cancellation_requests (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id       INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      membership_id   INTEGER,
      membership_name TEXT NOT NULL,
      reason          TEXT,
      status          TEXT NOT NULL DEFAULT 'pending',
      requested_at    INTEGER NOT NULL,
      handled_at      INTEGER,
      outcome         TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_cancellation_requests_client ON cancellation_requests(client_id, status);
    CREATE TABLE IF NOT EXISTS whatsapp_broadcasts (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      name        TEXT NOT NULL,
      message     TEXT NOT NULL DEFAULT '',
      audience    TEXT NOT NULL DEFAULT 'everyone',
      status      TEXT NOT NULL DEFAULT 'draft',
      send_at     INTEGER,
      created_at  INTEGER NOT NULL,
      started_at  INTEGER,
      finished_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS whatsapp_broadcast_sends (
      id                  INTEGER PRIMARY KEY AUTOINCREMENT,
      broadcast_id        INTEGER NOT NULL REFERENCES whatsapp_broadcasts(id) ON DELETE CASCADE,
      client_id           INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      status              TEXT NOT NULL DEFAULT 'queued',
      error               TEXT,
      provider_message_id TEXT,
      sent_at             INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_wa_sends_broadcast ON whatsapp_broadcast_sends(broadcast_id, status);
    CREATE TABLE IF NOT EXISTS jev_triage_trial (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_type       TEXT NOT NULL,
      message_id       INTEGER NOT NULL,
      channel          TEXT NOT NULL,
      claude_category  TEXT NOT NULL,
      claude_priority  TEXT NOT NULL,
      claude_sensitive INTEGER NOT NULL,
      jev_category     TEXT,
      jev_priority     TEXT,
      jev_sensitive    INTEGER,
      jev_confidence   REAL,
      jev_ms           INTEGER,
      error            TEXT,
      created_at       INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_jev_trial_created ON jev_triage_trial(created_at);
    CREATE TABLE IF NOT EXISTS habit_ticks (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id   INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      question_id INTEGER NOT NULL,
      day         TEXT NOT NULL,
      ticked_at   INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_habit_ticks_uniq ON habit_ticks(client_id, question_id, day);
    CREATE INDEX IF NOT EXISTS idx_habit_ticks_client_day ON habit_ticks(client_id, day);
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id   INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      endpoint    TEXT NOT NULL UNIQUE,
      p256dh      TEXT NOT NULL,
      auth        TEXT NOT NULL,
      user_agent  TEXT,
      created_at  INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_push_subscriptions_client ON push_subscriptions(client_id);
    CREATE TABLE IF NOT EXISTS push_log (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id   INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      key         TEXT NOT NULL,
      sent_at     INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_push_log_uniq ON push_log(client_id, key);
    CREATE TABLE IF NOT EXISTS push_prefs (
      client_id   INTEGER PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
      classes     INTEGER NOT NULL DEFAULT 1,
      checkins    INTEGER NOT NULL DEFAULT 1,
      habits      INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS wearable_days (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id     INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      provider      TEXT NOT NULL,
      day           TEXT NOT NULL,
      steps         INTEGER,
      active_kcal   INTEGER,
      resting_hr    INTEGER,
      hrv_ms        INTEGER,
      sleep_minutes INTEGER,
      sleep_score   INTEGER,
      readiness     INTEGER,
      weight_kg     REAL,
      body_fat_pct  REAL,
      updated_at    INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_wearable_days_uniq ON wearable_days(client_id, provider, day);
    CREATE TABLE IF NOT EXISTS client_measurements (
      client_id  INTEGER PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
      weight_kg  REAL NOT NULL,
      height_cm  REAL NOT NULL,
      age        INTEGER NOT NULL,
      sex        TEXT NOT NULL,
      pbf        REAL,
      entered_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS client_body_logs (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id  INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      logged_at  INTEGER NOT NULL,
      day        TEXT NOT NULL,
      weight_kg  REAL,
      waist_cm   REAL,
      hips_cm    REAL,
      chest_cm   REAL,
      arm_cm     REAL,
      thigh_cm   REAL,
      notes      TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_client_body_logs_client_logged ON client_body_logs(client_id, logged_at DESC);
    CREATE TABLE IF NOT EXISTS cycle_settings (
      client_id        INTEGER PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
      consent_at       INTEGER NOT NULL,
      share_with_coach INTEGER NOT NULL DEFAULT 0,
      mode             TEXT NOT NULL DEFAULT 'cycle',
      updated_at       INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS cycle_periods (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id  INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      start_day  TEXT NOT NULL,
      end_day    TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_cycle_periods_uniq ON cycle_periods(client_id, start_day);
    CREATE TABLE IF NOT EXISTS cycle_days (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id  INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      day        TEXT NOT NULL,
      energy     INTEGER,
      mood       INTEGER,
      sleep      INTEGER,
      pain       INTEGER,
      cravings   INTEGER,
      note       TEXT,
      updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_cycle_days_uniq ON cycle_days(client_id, day);
  `);

  // The member who sent a form from the client app (the Welcome Q&A in
  // lib/agreements.ts). Public /f/<slug> submissions leave it null. Additive.
  {
    const cols = sqlite.prepare("PRAGMA table_info(form_submissions)").all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === "client_id")) sqlite.exec("ALTER TABLE form_submissions ADD COLUMN client_id INTEGER");
  }

  // Supersets and circuits (lib/workoutGroupsModel.ts): an exercise "joined"
  // to the one above is done back to back with it. Additive.
  for (const table of ["workout_exercises", "workout_session_exercises"]) {
    const cols = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (cols.length && !cols.some((c) => c.name === "joined")) sqlite.exec(`ALTER TABLE ${table} ADD COLUMN joined INTEGER NOT NULL DEFAULT 0`);
  }

  // How a person arrived the visit they got in touch (lib/arrival.ts): JSON on
  // the lead, and on an online order until it becomes a lead. Additive.
  for (const table of ["leads", "offer_orders"]) {
    try {
      const cols = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
      if (!cols.find((c) => c.name === "arrival")) sqlite.exec(`ALTER TABLE ${table} ADD COLUMN arrival TEXT`);
    } catch (err) {
      console.error(`[db] ${table}.arrival migration failed:`, err);
    }
  }

  // Refunds of online orders (lib/offers/refundModel.ts): how much came off,
  // and the payment row the order wrote, so a refund can lower or remove it. Additive.
  try {
    const cols = sqlite.prepare("PRAGMA table_info(offer_orders)").all() as Array<{ name: string }>;
    if (cols.length && !cols.some((c) => c.name === "refunded_cents")) sqlite.exec("ALTER TABLE offer_orders ADD COLUMN refunded_cents INTEGER NOT NULL DEFAULT 0");
    if (cols.length && !cols.some((c) => c.name === "payment_id")) sqlite.exec("ALTER TABLE offer_orders ADD COLUMN payment_id INTEGER");
  } catch (err) {
    console.error("[db] offer_orders refund columns migration failed:", err);
  }

  // The marketing campaign an ad campaign is part of (lib/ads/campaignLink.ts). Additive.
  try {
    const cols = sqlite.prepare("PRAGMA table_info(ad_campaigns)").all() as Array<{ name: string }>;
    if (cols.length && !cols.some((c) => c.name === "campaign_id")) sqlite.exec("ALTER TABLE ad_campaigns ADD COLUMN campaign_id INTEGER");
  } catch (err) {
    console.error("[db] ad_campaigns.campaign_id migration failed:", err);
  }

  // A Meta campaign (any on the ad account) that is part of a marketing campaign (lib/ads/campaignLink.ts). Additive.
  try {
    sqlite.exec(`
      CREATE TABLE IF NOT EXISTS meta_campaign_links (
        meta_campaign_id TEXT PRIMARY KEY,
        campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
        created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
      );
    `);
  } catch (err) {
    console.error("[db] meta_campaign_links migration failed:", err);
  }

  // Where an outbound WhatsApp came from ("phone" = the business's own WhatsApp, not Adonis). Additive.
  for (const table of ["lead_messages", "client_messages"]) {
    try {
      const cols = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
      if (cols.length && !cols.some((c) => c.name === "origin")) sqlite.exec(`ALTER TABLE ${table} ADD COLUMN origin TEXT`);
    } catch (err) {
      console.error(`[db] ${table}.origin migration failed:`, err);
    }
  }

  // Why an outbound message failed (e.g. one file of several refused). Additive.
  for (const table of ["lead_messages", "client_messages"]) {
    try {
      const cols = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
      if (cols.length && !cols.some((c) => c.name === "error")) sqlite.exec(`ALTER TABLE ${table} ADD COLUMN error TEXT`);
    } catch (err) {
      console.error(`[db] ${table}.error migration failed:`, err);
    }
  }

  // Files sent with a one-to-one email (JSON MessageMedia[], lib/inbox/mediaModel). Additive.
  for (const table of ["client_emails", "email_messages"]) {
    try {
      const cols = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
      if (cols.length && !cols.some((c) => c.name === "media")) sqlite.exec(`ALTER TABLE ${table} ADD COLUMN media TEXT`);
    } catch (err) {
      console.error(`[db] ${table}.media migration failed:`, err);
    }
  }

  // Lead score from Jev (lib/leadScore.ts). Additive.
  try {
    const cols = sqlite.prepare("PRAGMA table_info(leads)").all() as Array<{ name: string }>;
    if (cols.length && !cols.some((c) => c.name === "lead_score")) sqlite.exec("ALTER TABLE leads ADD COLUMN lead_score INTEGER");
    if (cols.length && !cols.some((c) => c.name === "lead_next_step")) sqlite.exec("ALTER TABLE leads ADD COLUMN lead_next_step TEXT");
    if (cols.length && !cols.some((c) => c.name === "lead_scored_at")) sqlite.exec("ALTER TABLE leads ADD COLUMN lead_scored_at INTEGER");
    if (cols.length && !cols.some((c) => c.name === "hot_reason")) sqlite.exec("ALTER TABLE leads ADD COLUMN hot_reason TEXT");
  } catch (err) {
    console.error("[db] leads.lead_score migration failed:", err);
  }

  // DIY training and the program library (lib/programs). Gym copies of
  // platform programs, platform programs a gym hid, member enrolments (each
  // with a snapshot of the template it started from), their change log, and
  // the programs members build for themselves. Additive; idempotent.
  //
  // Deliberately NOT wrapped in a swallowing try/catch. The ALTERs below add
  // columns to tables the app already reads (clients, workout_sessions,
  // workout_session_exercises, workout_set_logs), and a drizzle select()
  // names every schema column. If one failed and was only logged, this
  // connection would be cached without the column and every read of that
  // table would fail for the business until a restart. Throwing here fails
  // the open instead (openTenantDb caches nothing), so the next request
  // retries it.
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS program_templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      based_on TEXT NOT NULL,
      engine TEXT NOT NULL,
      name TEXT NOT NULL,
      template_json TEXT NOT NULL,
      created_by INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS program_library_hidden (
      program_key TEXT PRIMARY KEY,
      hidden_by INTEGER,
      hidden_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS program_enrolments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      program_key TEXT,
      copy_id INTEGER REFERENCES program_templates(id) ON DELETE SET NULL,
      template_json TEXT NOT NULL,
      maxes_json TEXT NOT NULL DEFAULT '{}',
      tms_json TEXT NOT NULL DEFAULT '{}',
      week INTEGER NOT NULL DEFAULT 0,
      day INTEGER NOT NULL DEFAULT 0,
      state_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'active',
      start_date TEXT NOT NULL,
      weekdays TEXT NOT NULL DEFAULT '',
      assigned_by INTEGER,
      assigned_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      ended_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_program_enrolments_client ON program_enrolments(client_id, status);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_program_enrolments_live ON program_enrolments(client_id) WHERE status IN ('active', 'paused');
    CREATE TABLE IF NOT EXISTS program_enrolment_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      enrolment_id INTEGER NOT NULL REFERENCES program_enrolments(id) ON DELETE CASCADE,
      at INTEGER NOT NULL,
      actor TEXT NOT NULL,
      actor_name TEXT,
      kind TEXT NOT NULL,
      reason TEXT NOT NULL,
      before_json TEXT,
      after_json TEXT,
      session_id INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_program_events_enrolment ON program_enrolment_events(enrolment_id, at);
    CREATE TABLE IF NOT EXISTS member_programs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      template_json TEXT NOT NULL,
      maxes_json TEXT NOT NULL DEFAULT '{}',
      based_on TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_member_programs_client ON member_programs(client_id, updated_at);
    CREATE TABLE IF NOT EXISTS person_link_decisions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
      client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      decision TEXT NOT NULL CHECK (decision IN ('join', 'separate')),
      decided_by_user_id INTEGER,
      decided_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_person_link_decisions_pair ON person_link_decisions(lead_id, client_id);
  `);
  {
    const addColumn = (table: string, column: string, ddl: string) => {
      const cols = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
      if (cols.length && !cols.some((c) => c.name === column)) sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
    };
    addColumn("clients", "training_mode", "training_mode TEXT NOT NULL DEFAULT 'coach'");
    addColumn("clients", "weight_unit", "weight_unit TEXT NOT NULL DEFAULT 'kg'");
    addColumn("clients", "plate_step_kg", "plate_step_kg REAL NOT NULL DEFAULT 2.5");
    addColumn("workout_sessions", "enrolment_id", "enrolment_id INTEGER");
    addColumn("workout_session_exercises", "rx_json", "rx_json TEXT");
    addColumn("workout_set_logs", "target_weight_kg", "target_weight_kg REAL");
    addColumn("workout_set_logs", "rpe", "rpe REAL");
    addColumn("program_enrolments", "assigned_by", "assigned_by INTEGER");
    addColumn("program_enrolments", "assigned_at", "assigned_at INTEGER");
    // Weeks and target load in Workout programs (lib/workoutModel.ts). Every
    // existing day is week 1. Additive. migrations/dropExerciseIdFk.ts keeps
    // `load` (and `joined`) if it ever rebuilds workout_exercises after this.
    addColumn("workout_days", "week", "week INTEGER NOT NULL DEFAULT 1");
    addColumn("workout_exercises", "load", "load TEXT");
    addColumn("workout_session_exercises", "load", "load TEXT");
  }

  // The online voucher store (lib/vouchers). Not wrapped in a swallowing
  // try/catch, for the reason given above the DIY training block: every
  // drizzle select on gift_vouchers names the new columns, so a failed ALTER
  // must fail the open rather than leave a cached connection without them.
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS voucher_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL CHECK (kind IN ('amount', 'treatment')),
      value_cents INTEGER NOT NULL,
      therapy_id INTEGER REFERENCES therapies(id) ON DELETE SET NULL,
      buyer_name TEXT NOT NULL,
      buyer_email TEXT NOT NULL,
      recipient_name TEXT NOT NULL,
      recipient_email TEXT,
      from_name TEXT NOT NULL,
      message TEXT,
      colourway TEXT NOT NULL,
      deliver_to TEXT NOT NULL CHECK (deliver_to IN ('buyer', 'recipient')),
      deliver_on TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      stripe_account_id TEXT NOT NULL,
      stripe_session_id TEXT UNIQUE,
      payment_intent_id TEXT,
      gift_voucher_id INTEGER REFERENCES gift_vouchers(id) ON DELETE SET NULL,
      site_id INTEGER,
      site_url TEXT NOT NULL,
      delivered_at INTEGER,
      delivery_error TEXT,
      arrival TEXT,
      created_at INTEGER NOT NULL,
      paid_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_voucher_orders_pi ON voucher_orders(payment_intent_id);
    CREATE INDEX IF NOT EXISTS idx_voucher_orders_delivery ON voucher_orders(status, deliver_to, delivered_at);
    CREATE TABLE IF NOT EXISTS voucher_redemptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      voucher_id INTEGER NOT NULL REFERENCES gift_vouchers(id) ON DELETE CASCADE,
      amount_eur REAL NOT NULL,
      appointment_id INTEGER REFERENCES appointments(id) ON DELETE SET NULL,
      payment_id INTEGER REFERENCES payments(id) ON DELETE SET NULL,
      redeemed_by_user_id INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_voucher_redemptions_voucher ON voucher_redemptions(voucher_id, created_at);
    CREATE TABLE IF NOT EXISTS receipts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      number TEXT NOT NULL UNIQUE,
      payment_id INTEGER,
      offer_order_id INTEGER,
      voucher_order_id INTEGER,
      gift_voucher_id INTEGER,
      client_id INTEGER,
      issued_at INTEGER NOT NULL,
      total_cents INTEGER NOT NULL,
      voided_at INTEGER,
      emailed_at INTEGER,
      paid_at INTEGER
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_receipts_payment ON receipts(payment_id) WHERE payment_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_receipts_offer_order ON receipts(offer_order_id) WHERE offer_order_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_receipts_voucher_order ON receipts(voucher_order_id) WHERE voucher_order_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_receipts_gift_voucher ON receipts(gift_voucher_id) WHERE gift_voucher_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_receipts_client ON receipts(client_id);
    CREATE TABLE IF NOT EXISTS notifications (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      kind        TEXT NOT NULL,
      title       TEXT NOT NULL,
      body        TEXT NOT NULL DEFAULT '',
      href        TEXT NOT NULL,
      dedupe_key  TEXT NOT NULL UNIQUE,
      admin_only  INTEGER NOT NULL DEFAULT 0,
      created_at  INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(created_at);
    CREATE TABLE IF NOT EXISTS notification_reads (
      user_id          INTEGER NOT NULL,
      notification_id  INTEGER NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
      PRIMARY KEY (user_id, notification_id)
    );
    CREATE TABLE IF NOT EXISTS notification_state (
      user_id          INTEGER PRIMARY KEY,
      read_all_before  INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS notification_prefs (
      user_id  INTEGER NOT NULL,
      kind     TEXT NOT NULL,
      in_app   INTEGER NOT NULL DEFAULT 1,
      push     INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY (user_id, kind)
    );
    CREATE TABLE IF NOT EXISTS staff_push_subscriptions (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     INTEGER NOT NULL,
      endpoint    TEXT NOT NULL UNIQUE,
      p256dh      TEXT NOT NULL,
      auth        TEXT NOT NULL,
      user_agent  TEXT,
      created_at  INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_staff_push_subscriptions_user ON staff_push_subscriptions(user_id);
  `);
  {
    const giftCols = sqlite.prepare("PRAGMA table_info(gift_vouchers)").all() as Array<{ name: string }>;
    const addGiftColumn = (column: string, ddl: string) => {
      if (giftCols.length && !giftCols.some((c) => c.name === column)) sqlite.exec(`ALTER TABLE gift_vouchers ADD COLUMN ${ddl}`);
    };
    addGiftColumn("source", "source TEXT NOT NULL DEFAULT 'staff'");
    addGiftColumn("kind", "kind TEXT NOT NULL DEFAULT 'amount'");
    addGiftColumn("voucher_order_id", "voucher_order_id INTEGER");
    addGiftColumn("message", "message TEXT");
    addGiftColumn("colourway", "colourway TEXT");
    addGiftColumn("view_token", "view_token TEXT");
    addGiftColumn("cancelled_at", "cancelled_at INTEGER");
    addGiftColumn("payment_method", "payment_method TEXT");
    // receipts.emailed_at: in the CREATE above for new files; added here for a file made before it.
    const receiptCols = sqlite.prepare("PRAGMA table_info(receipts)").all() as Array<{ name: string }>;
    if (receiptCols.length && !receiptCols.some((c) => c.name === "emailed_at")) sqlite.exec("ALTER TABLE receipts ADD COLUMN emailed_at INTEGER");
    if (receiptCols.length && !receiptCols.some((c) => c.name === "paid_at")) sqlite.exec("ALTER TABLE receipts ADD COLUMN paid_at INTEGER");
    // Vouchers are tracked by phone: a buyer always has the recipient's number.
    addGiftColumn("purchaser_phone", "purchaser_phone TEXT");
    addGiftColumn("recipient_phone", "recipient_phone TEXT");
    addGiftColumn("recipient_email", "recipient_email TEXT");
    addGiftColumn("emailed_to", "emailed_to TEXT");
    addGiftColumn("emailed_at", "emailed_at INTEGER");
    sqlite.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_gift_vouchers_view_token ON gift_vouchers(view_token) WHERE view_token IS NOT NULL");
    const orderCols = sqlite.prepare("PRAGMA table_info(voucher_orders)").all() as Array<{ name: string }>;
    const addOrderColumn = (column: string, ddl: string) => {
      if (orderCols.length && !orderCols.some((c) => c.name === column)) sqlite.exec(`ALTER TABLE voucher_orders ADD COLUMN ${ddl}`);
    };
    addOrderColumn("buyer_phone", "buyer_phone TEXT");
    addOrderColumn("recipient_phone", "recipient_phone TEXT");
    addOrderColumn("delivered_via", "delivered_via TEXT");
    addOrderColumn("arrival", "arrival TEXT");
  }

  // Dashboard slice 2: stamp each event recorder's start date once.
  try {
    sqlite.exec(RECORDER_START_SQL);
  } catch (err) {
    console.error("[recorders] could not stamp recorder start dates", err);
  }

  // email_events.provider_event_id: in the CREATE above for new files; added
  // here for any file that already has the table (dev copies), then indexed.
  try {
    const cols = sqlite.prepare("PRAGMA table_info(email_events)").all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === "provider_event_id")) {
      sqlite.exec("ALTER TABLE email_events ADD COLUMN provider_event_id TEXT");
    }
    sqlite.exec(
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_email_events_provider ON email_events(provider_event_id) WHERE provider_event_id IS NOT NULL",
    );
  } catch (err) {
    console.error("[recorder:email_events] could not add provider_event_id", err);
  }

  // Visitor hashes are only ever kept for the current UTC day.
  try {
    sqlite.exec("DELETE FROM site_visitor_hashes WHERE day < strftime('%Y-%m-%d','now')");
  } catch (err) {
    console.error("[recorder:page_views] could not purge old visitor hashes", err);
  }

  // Lead follow-up flows (lib/leadFlows): the follow-up columns carry a stable
  // key so flows find them on every board whatever they are renamed to.
  // Additive. NOT swallowed: drizzle selects every schema column, so a
  // connection cached without this column would fail every stage read.
  {
    const cols = sqlite.prepare("PRAGMA table_info(pipeline_stages)").all() as Array<{ name: string }>;
    if (cols.length && !cols.some((c) => c.name === "system_key")) sqlite.exec("ALTER TABLE pipeline_stages ADD COLUMN system_key TEXT");
    sqlite.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_pipeline_stages_pipeline_key ON pipeline_stages(pipeline_id, system_key)");
  }

  // Lead follow-up flows (lib/leadFlows): runs, and the queue/trigger/message
  // columns they use. Additive and idempotent. NOT swallowed, for the same
  // reason as the system_key column above.
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS lead_flow_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead_id INTEGER NOT NULL,
      trigger_key TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      stop_reason TEXT,
      started_at INTEGER NOT NULL,
      ended_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_lead_flow_runs_lead ON lead_flow_runs(lead_id, status);
    CREATE TABLE IF NOT EXISTS lead_calls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead_id INTEGER NOT NULL,
      kind TEXT NOT NULL,
      outcome TEXT,
      scheduled_for INTEGER,
      scheduled_day TEXT,
      calendar_event_id INTEGER,
      note TEXT,
      user_id INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_lead_calls_lead ON lead_calls(lead_id, created_at);
  `);
  {
    const addColumn = (table: string, column: string, ddl: string) => {
      const cols = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
      if (cols.length && !cols.some((c) => c.name === column)) sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
    };
    addColumn("automation_queue", "run_id", "run_id INTEGER");
    addColumn("automation_queue", "step", "step INTEGER");
    addColumn("automation_queue", "kind", "kind TEXT NOT NULL DEFAULT 'message'");
    addColumn("automation_queue", "payload", "payload TEXT");
    addColumn("automation_queue", "provider_message_id", "provider_message_id TEXT");
    addColumn("automation_triggers", "start_column", "start_column TEXT");
    addColumn("automation_triggers", "finish_column", "finish_column TEXT");
    addColumn("automation_triggers", "finish_after_value", "finish_after_value INTEGER");
    addColumn("automation_triggers", "finish_after_unit", "finish_after_unit TEXT");
    addColumn("automation_messages", "match_interest", "match_interest TEXT");
    sqlite.exec("CREATE INDEX IF NOT EXISTS idx_automation_queue_lead ON automation_queue(lead_id, status)");
    sqlite.exec("CREATE INDEX IF NOT EXISTS idx_automation_queue_provider ON automation_queue(provider_message_id)");
    addColumn("leads", "marketing_consent_at", "marketing_consent_at INTEGER");
    addColumn("leads", "marketing_consent_source", "marketing_consent_source TEXT");
    addColumn("leads", "assigned_user_id", "assigned_user_id INTEGER");
    addColumn("notifications", "for_user_id", "for_user_id INTEGER");
    // GoHighLevel import (lib/ghlImport): do not contact, who placed a run,
    // and the per-person import record.
    addColumn("leads", "do_not_contact", "do_not_contact INTEGER NOT NULL DEFAULT 0");
    // Direct messages from someone new stay in the Inbox, off the board (lib/leads addToPipeline).
    addColumn("leads", "inbox_only", "inbox_only INTEGER NOT NULL DEFAULT 0");
    // A lead list imported with follow-ups off is not "waiting" (lib/leads/importList.ts).
    addColumn("leads", "import_quiet", "import_quiet INTEGER NOT NULL DEFAULT 0");
    // The business's WhatsApp contacts, for the Contacts page (lib/whatsapp/contactsSync).
    sqlite.exec(`
      CREATE TABLE IF NOT EXISTS whatsapp_contacts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        phone TEXT NOT NULL UNIQUE,
        name TEXT,
        saved INTEGER NOT NULL DEFAULT 0,
        last_chat_at INTEGER,
        hidden INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
        updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
      );
    `);
    addColumn("lead_flow_runs", "source", "source TEXT");
    sqlite.exec(`
      CREATE TABLE IF NOT EXISTS ghl_import_people (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ghl_contact_id TEXT NOT NULL,
        ghl_opportunity_id TEXT,
        lead_id INTEGER,
        client_id INTEGER,
        contact_id INTEGER,
        outcome TEXT NOT NULL,
        ghl_stage TEXT,
        days_in_stage INTEGER,
        ghl_source TEXT,
        tags TEXT,
        treatment TEXT,
        used_before TEXT,
        town TEXT,
        staff_medical_note TEXT,
        do_not_contact INTEGER NOT NULL DEFAULT 0,
        imported_at INTEGER NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_ghl_import_people_contact ON ghl_import_people(ghl_contact_id);
      CREATE INDEX IF NOT EXISTS idx_ghl_import_people_lead ON ghl_import_people(lead_id);
      CREATE INDEX IF NOT EXISTS idx_ghl_import_people_client ON ghl_import_people(client_id);
    `);
    // Later lead-flow columns go here.
  }

  // Inbox read markers (lib/conversation/reads): when staff last opened a
  // chat. Additive and idempotent. NOT swallowed: the inbox list and the nav
  // badge read it on every page.
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS conversation_reads (
      owner_type TEXT NOT NULL,
      owner_id INTEGER NOT NULL,
      channel TEXT NOT NULL,
      read_at INTEGER NOT NULL,
      PRIMARY KEY (owner_type, owner_id, channel)
    );
    -- The unread-chats count (nav badge, dashboard) takes the latest inbound
    -- message per person; these let it read the index alone.
    CREATE INDEX IF NOT EXISTS idx_lead_messages_lead_dir_created ON lead_messages(lead_id, direction, created_at);
    CREATE INDEX IF NOT EXISTS idx_client_messages_client_dir_created ON client_messages(client_id, direction, created_at);
  `);
  // When read tracking began. Chats whose latest inbound message is older than
  // this are not unread (lib/conversation), so the first deploy does not
  // flag every past chat. INSERT OR IGNORE on every boot: the first boot that
  // runs this code sets it, later boots leave it. The settings table holds it
  // as a JSON number, like the other small per-tenant values.
  sqlite
    .prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('chat_read_tracking_started_at', ?)")
    .run(JSON.stringify(Date.now()));
  // When gym package credits began to be counted from class bookings
  // (lib/sessionPackagesModel). Classes before this instant are not counted:
  // staff already counted them by hand with +/-, which stays as the
  // adjustment. Same pattern as above: the first boot sets it, later boots
  // leave it.
  sqlite
    .prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('package_booking_count_started_at', ?)")
    .run(JSON.stringify(Date.now()));
  // Membership billing cycle snapshot (lib/membershipsModel membershipCycle):
  // null reads the plan's cycle. Written when a plan's cycle is edited, so
  // existing holders keep the cycle they signed up on. Additive, no backfill.
  {
    const cols = sqlite.prepare("PRAGMA table_info(client_memberships)").all() as Array<{ name: string }>;
    if (cols.length && !cols.some((c) => c.name === "billing_interval")) {
      sqlite.exec("ALTER TABLE client_memberships ADD COLUMN billing_interval TEXT");
    }
    if (cols.length && !cols.some((c) => c.name === "billing_count")) {
      sqlite.exec("ALTER TABLE client_memberships ADD COLUMN billing_count INTEGER");
    }
  }
  // The linked lead that wrote a client-owned chat message (client_messages.via_lead_id,
  // lib/messaging/conversationOwner), so a reply goes to that number. Additive, no backfill.
  {
    const cols = sqlite.prepare("PRAGMA table_info(client_messages)").all() as Array<{ name: string }>;
    if (cols.length && !cols.some((c) => c.name === "via_lead_id")) {
      sqlite.exec("ALTER TABLE client_messages ADD COLUMN via_lead_id INTEGER");
    }
  }
  // Coach-controlled starting position on an assigned workout program (e.g. start client on Week 5).
  {
    const cols = sqlite.prepare("PRAGMA table_info(client_workout_programs)").all() as Array<{ name: string }>;
    if (cols.length && !cols.some((c) => c.name === "start_day_position")) {
      sqlite.exec("ALTER TABLE client_workout_programs ADD COLUMN start_day_position INTEGER NOT NULL DEFAULT 0");
    }
    if (cols.length && !cols.some((c) => c.name === "start_updated_at")) {
      sqlite.exec("ALTER TABLE client_workout_programs ADD COLUMN start_updated_at INTEGER");
    }
  }
  // Earlier (source, source_lead_id) pairs of a lead (lib/leads upsertLead):
  // a person's second enquiry joins their card, which then carries the new
  // pair. Additive, no backfill.
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS lead_source_refs (
      source TEXT NOT NULL,
      source_lead_id TEXT NOT NULL,
      lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      PRIMARY KEY (source, source_lead_id)
    );
    CREATE INDEX IF NOT EXISTS idx_lead_source_refs_lead ON lead_source_refs(lead_id);

    CREATE TABLE IF NOT EXISTS adonis_actions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      domain TEXT NOT NULL,
      dedupe_key TEXT NOT NULL,
      status TEXT NOT NULL,
      priority INTEGER NOT NULL DEFAULT 50,
      confidence REAL NOT NULL DEFAULT 0.9,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      target_label TEXT NOT NULL,
      title TEXT NOT NULL,
      rationale TEXT NOT NULL,
      preview_text TEXT NOT NULL,
      edited_text TEXT,
      payload_json TEXT NOT NULL,
      expected_value_cents INTEGER NOT NULL DEFAULT 0,
      verified_value_cents INTEGER,
      verified_reason TEXT,
      verified_at INTEGER,
      minutes_saved INTEGER NOT NULL DEFAULT 4,
      autonomy_tier TEXT NOT NULL,
      guardrail_reasons_json TEXT NOT NULL DEFAULT '[]',
      outcome_error TEXT,
      decided_by_user_id INTEGER,
      created_at INTEGER NOT NULL,
      decided_at INTEGER,
      executed_at INTEGER,
      expires_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_adonis_actions_status_prio ON adonis_actions(status, priority, created_at);
    CREATE INDEX IF NOT EXISTS idx_adonis_actions_domain_dedupe ON adonis_actions(domain, dedupe_key);
    CREATE INDEX IF NOT EXISTS idx_adonis_actions_target_exec ON adonis_actions(target_type, target_id, executed_at);

    CREATE TABLE IF NOT EXISTS outreach_campaigns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      location_query TEXT NOT NULL,
      lat REAL,
      lng REAL,
      radius_km INTEGER NOT NULL DEFAULT 15,
      keywords_json TEXT NOT NULL DEFAULT '[]',
      offer_pitch TEXT NOT NULL DEFAULT '',
      follow_up_count INTEGER NOT NULL DEFAULT 2,
      follow_up_gap_days INTEGER NOT NULL DEFAULT 4,
      daily_send_cap INTEGER NOT NULL DEFAULT 15,
      status TEXT NOT NULL DEFAULT 'draft',
      consecutive_failures INTEGER NOT NULL DEFAULT 0,
      pause_reason TEXT,
      pipeline_id INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS outreach_prospects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campaign_id INTEGER NOT NULL REFERENCES outreach_campaigns(id) ON DELETE CASCADE,
      place_id TEXT NOT NULL,
      business_name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      distance_km REAL,
      rating REAL,
      review_count INTEGER,
      phone TEXT,
      website_url TEXT,
      website_domain TEXT,
      google_maps_url TEXT,
      email TEXT,
      email_candidates_json TEXT NOT NULL DEFAULT '[]',
      contact_page_url TEXT,
      social_links_json TEXT NOT NULL DEFAULT '{}',
      site_summary TEXT NOT NULL DEFAULT '',
      enrich_status TEXT NOT NULL DEFAULT 'pending',
      enrich_error TEXT,
      channel TEXT NOT NULL DEFAULT 'email',
      status TEXT NOT NULL DEFAULT 'discovered',
      call_status TEXT,
      call_notes TEXT NOT NULL DEFAULT '',
      promoted_lead_id INTEGER,
      last_contacted_at INTEGER,
      replied_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_outreach_prospects_campaign_place ON outreach_prospects(campaign_id, place_id);
    CREATE INDEX IF NOT EXISTS idx_outreach_prospects_campaign_status ON outreach_prospects(campaign_id, status);
    CREATE INDEX IF NOT EXISTS idx_outreach_prospects_domain ON outreach_prospects(website_domain);
    CREATE INDEX IF NOT EXISTS idx_outreach_prospects_place ON outreach_prospects(place_id);

    CREATE TABLE IF NOT EXISTS outreach_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campaign_id INTEGER NOT NULL REFERENCES outreach_campaigns(id) ON DELETE CASCADE,
      prospect_id INTEGER NOT NULL REFERENCES outreach_prospects(id) ON DELETE CASCADE,
      step INTEGER NOT NULL,
      subject TEXT NOT NULL,
      body_text TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      scheduled_for INTEGER,
      sent_at INTEGER,
      provider_message_id TEXT,
      thread_key TEXT,
      error TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_outreach_messages_prospect_step ON outreach_messages(prospect_id, step);
    CREATE INDEX IF NOT EXISTS idx_outreach_messages_status_sched ON outreach_messages(status, scheduled_for);

    CREATE TABLE IF NOT EXISTS outreach_suppressions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT,
      domain TEXT,
      reason TEXT NOT NULL,
      source_prospect_id INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_outreach_suppressions_email ON outreach_suppressions(email);
    CREATE INDEX IF NOT EXISTS idx_outreach_suppressions_domain ON outreach_suppressions(domain);

    CREATE TABLE IF NOT EXISTS custom_fields (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      key TEXT NOT NULL UNIQUE,
      label TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'manual',
      sensitive INTEGER NOT NULL DEFAULT 0,
      archived INTEGER NOT NULL DEFAULT 0,
      position INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_custom_fields_key ON custom_fields(key);

    CREATE TABLE IF NOT EXISTS custom_field_values (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entity_type TEXT NOT NULL,
      entity_id INTEGER NOT NULL,
      field_id INTEGER NOT NULL REFERENCES custom_fields(id) ON DELETE CASCADE,
      value TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'manual',
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_custom_field_values_entity_field ON custom_field_values(entity_type, entity_id, field_id);
    CREATE INDEX IF NOT EXISTS idx_custom_field_values_entity ON custom_field_values(entity_type, entity_id);
    CREATE INDEX IF NOT EXISTS idx_custom_field_values_field ON custom_field_values(field_id);
  `);

  // Membership, package, and class parity columns for existing tenant DBs.
  // Each block is idempotent so live databases upgrade automatically on boot.
  for (const [table, defs] of [
    [
      "membership_plans",
      [
        ["sync_usage_interval", "sync_usage_interval INTEGER NOT NULL DEFAULT 1"],
        ["usage_interval", "usage_interval TEXT"],
        ["usage_count", "usage_count INTEGER"],
        ["pro_rate_day", "pro_rate_day INTEGER"],
        ["presale_ends", "presale_ends TEXT"],
        ["priority_booking_count", "priority_booking_count INTEGER NOT NULL DEFAULT 1"],
        ["priority_booking_unit", "priority_booking_unit TEXT NOT NULL DEFAULT 'day'"],
        ["linked_clients_limit", "linked_clients_limit INTEGER NOT NULL DEFAULT 0"],
      ],
    ],
    [
      "client_memberships",
      [
        ["end_date", "end_date TEXT"],
        ["stripe_customer_id", "stripe_customer_id TEXT"],
        ["stripe_subscription_id", "stripe_subscription_id TEXT"],
        ["stripe_status", "stripe_status TEXT"],
        ["billing_migrated_at", "billing_migrated_at INTEGER"],
        ["notes", "notes TEXT"],
      ],
    ],
    [
      "package_plans",
      [
        ["restricted_membership_ids", "restricted_membership_ids TEXT"],
        ["priority_booking_count", "priority_booking_count INTEGER NOT NULL DEFAULT 1"],
        ["priority_booking_unit", "priority_booking_unit TEXT NOT NULL DEFAULT 'day'"],
      ],
    ],
    [
      "class_schedules",
      [
        ["requires_credit", "requires_credit INTEGER NOT NULL DEFAULT 1"],
        ["booking_cutoff_minutes", "booking_cutoff_minutes INTEGER"],
        ["cancel_cutoff_minutes", "cancel_cutoff_minutes INTEGER"],
      ],
    ],
    [
      "class_sessions",
      [
        ["requires_credit", "requires_credit INTEGER NOT NULL DEFAULT 1"],
        ["booking_cutoff_minutes", "booking_cutoff_minutes INTEGER"],
        ["cancel_cutoff_minutes", "cancel_cutoff_minutes INTEGER"],
      ],
    ],
  ] as Array<[string, Array<[string, string]>]>) {
    const cols = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.length) continue;
    const have = new Set(cols.map((c) => c.name));
    for (const [col, ddl] of defs) {
      if (!have.has(col)) {
        sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
      }
    }
  }

  sqlite.exec(`
    CREATE INDEX IF NOT EXISTS idx_client_memberships_stripe_sub
      ON client_memberships(stripe_subscription_id);

    CREATE TABLE IF NOT EXISTS client_workout_circuits (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id   INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      circuit_id  INTEGER NOT NULL REFERENCES circuits(id) ON DELETE CASCADE,
      assigned_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_client_circuit_uniq ON client_workout_circuits(client_id, circuit_id);
    CREATE INDEX IF NOT EXISTS idx_client_circuit_client ON client_workout_circuits(client_id);

    CREATE TABLE IF NOT EXISTS gaa_squads (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      name             TEXT NOT NULL,
      code             TEXT NOT NULL DEFAULT 'hurling',
      age_group        TEXT,
      season           TEXT,
      default_format   INTEGER NOT NULL DEFAULT 15,
      primary_colour   TEXT,
      secondary_colour TEXT,
      is_archived      INTEGER NOT NULL DEFAULT 0,
      created_at       INTEGER NOT NULL,
      updated_at       INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS gaa_squad_members (
      id                  INTEGER PRIMARY KEY AUTOINCREMENT,
      squad_id            INTEGER NOT NULL REFERENCES gaa_squads(id) ON DELETE CASCADE,
      client_id           INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      primary_position    TEXT,
      secondary_position  TEXT,
      position_group      TEXT,
      default_jersey      INTEGER,
      preferred_side      TEXT,
      availability_status TEXT NOT NULL DEFAULT 'fit',
      availability_note   TEXT,
      added_at            INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_gaa_squad_members_squad_client ON gaa_squad_members(squad_id, client_id);
    CREATE INDEX IF NOT EXISTS idx_gaa_squad_members_client ON gaa_squad_members(client_id);

    CREATE TABLE IF NOT EXISTS gaa_events (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      squad_id      INTEGER NOT NULL REFERENCES gaa_squads(id) ON DELETE CASCADE,
      kind          TEXT NOT NULL DEFAULT 'match',
      title         TEXT NOT NULL,
      opponent      TEXT,
      competition   TEXT,
      home_away     TEXT NOT NULL DEFAULT 'home',
      date          TEXT NOT NULL,
      start_time    TEXT NOT NULL,
      meet_time     TEXT,
      venue_name    TEXT,
      venue_address TEXT,
      venue_eircode TEXT,
      venue_maps_url TEXT,
      notes         TEXT,
      status        TEXT NOT NULL DEFAULT 'scheduled',
      our_goals     INTEGER,
      our_points    INTEGER,
      opp_goals     INTEGER,
      opp_points    INTEGER,
      created_at    INTEGER NOT NULL,
      updated_at    INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_gaa_events_squad_date ON gaa_events(squad_id, date, start_time);

    CREATE TABLE IF NOT EXISTS gaa_event_rsvps (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id       INTEGER NOT NULL REFERENCES gaa_events(id) ON DELETE CASCADE,
      client_id      INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      status         TEXT NOT NULL,
      reason         TEXT,
      attended       INTEGER,
      minutes_played INTEGER,
      updated_at     INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_gaa_event_rsvps_event_client ON gaa_event_rsvps(event_id, client_id);
    CREATE INDEX IF NOT EXISTS idx_gaa_event_rsvps_client ON gaa_event_rsvps(client_id);

    CREATE TABLE IF NOT EXISTS gaa_team_sheets (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      squad_id       INTEGER NOT NULL REFERENCES gaa_squads(id) ON DELETE CASCADE,
      event_id       INTEGER REFERENCES gaa_events(id) ON DELETE SET NULL,
      title          TEXT NOT NULL,
      format         INTEGER NOT NULL DEFAULT 15,
      status         TEXT NOT NULL DEFAULT 'draft',
      published_at   INTEGER,
      tactical_notes TEXT,
      created_at     INTEGER NOT NULL,
      updated_at     INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_gaa_team_sheets_squad ON gaa_team_sheets(squad_id);
    CREATE UNIQUE INDEX IF NOT EXISTS uq_gaa_team_sheets_event ON gaa_team_sheets(event_id) WHERE event_id IS NOT NULL;

    CREATE TABLE IF NOT EXISTS gaa_team_sheet_slots (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      team_sheet_id INTEGER NOT NULL REFERENCES gaa_team_sheets(id) ON DELETE CASCADE,
      slot_number   INTEGER NOT NULL,
      client_id     INTEGER REFERENCES clients(id) ON DELETE SET NULL,
      custom_label  TEXT,
      role_badge    TEXT,
      note          TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_gaa_team_sheet_slots_sheet_slot ON gaa_team_sheet_slots(team_sheet_id, slot_number);

    CREATE TABLE IF NOT EXISTS workflow_folders (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT NOT NULL,
      color      TEXT,
      position   INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workflows (
      id                  INTEGER PRIMARY KEY AUTOINCREMENT,
      slug                TEXT UNIQUE,
      legacy_trigger_key  TEXT UNIQUE,
      folder_id           INTEGER REFERENCES workflow_folders(id) ON DELETE SET NULL,
      name                TEXT NOT NULL,
      description         TEXT NOT NULL DEFAULT '',
      status              TEXT NOT NULL DEFAULT 'draft',
      trigger_type        TEXT NOT NULL,
      trigger_config_json TEXT NOT NULL DEFAULT '{}',
      steps_json          TEXT NOT NULL DEFAULT '[]',
      settings_json       TEXT NOT NULL DEFAULT '{}',
      webhook_token       TEXT UNIQUE,
      template_id         TEXT,
      last_webhook_payload_json TEXT,
      last_webhook_at     INTEGER,
      created_at          INTEGER NOT NULL,
      updated_at          INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_workflows_trigger_status ON workflows(trigger_type, status);

    CREATE TABLE IF NOT EXISTS workflow_runs (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      workflow_id     INTEGER NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
      status          TEXT NOT NULL DEFAULT 'active',
      contact_type    TEXT NOT NULL DEFAULT 'external',
      lead_id         INTEGER,
      client_id       INTEGER,
      contact_name    TEXT,
      contact_email   TEXT,
      contact_phone   TEXT,
      trigger_event   TEXT NOT NULL,
      current_step_id TEXT,
      next_run_at     INTEGER,
      context_json    TEXT NOT NULL DEFAULT '{}',
      stop_reason     TEXT,
      error           TEXT,
      retry_count     INTEGER NOT NULL DEFAULT 0,
      entity_key      TEXT,
      claimed_at      INTEGER,
      started_at      INTEGER NOT NULL,
      ended_at        INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_workflow_runs_due ON workflow_runs(status, next_run_at);
    CREATE INDEX IF NOT EXISTS idx_workflow_runs_workflow ON workflow_runs(workflow_id, started_at);
    CREATE INDEX IF NOT EXISTS idx_workflow_runs_lead ON workflow_runs(lead_id, status);
    CREATE INDEX IF NOT EXISTS idx_workflow_runs_client ON workflow_runs(client_id, status);

    CREATE TABLE IF NOT EXISTS workflow_step_logs (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id      INTEGER NOT NULL REFERENCES workflow_runs(id) ON DELETE CASCADE,
      workflow_id INTEGER NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
      step_id     TEXT NOT NULL,
      step_type   TEXT NOT NULL,
      step_label  TEXT NOT NULL DEFAULT '',
      status      TEXT NOT NULL,
      summary     TEXT NOT NULL DEFAULT '',
      output_json TEXT,
      error       TEXT,
      provider_message_id TEXT,
      executed_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_workflow_step_logs_run ON workflow_step_logs(run_id, executed_at);
    CREATE INDEX IF NOT EXISTS idx_workflow_step_logs_wf_step ON workflow_step_logs(workflow_id, step_id);
  `);
  {
    const logCols = new Set(
      (sqlite.prepare("PRAGMA table_info(workflow_step_logs)").all() as { name: string }[]).map((c) => c.name),
    );
    if (!logCols.has("provider_message_id")) {
      sqlite.exec("ALTER TABLE workflow_step_logs ADD COLUMN provider_message_id TEXT");
    }
    sqlite.exec(
      "CREATE INDEX IF NOT EXISTS idx_workflow_step_logs_provider ON workflow_step_logs(provider_message_id)",
    );
  }

  // Additive unified Cardio & Circuit columns for existing tenant DBs.
  for (const [table, defs] of [
    [
      "workout_exercises",
      [
        ["block_type", "block_type TEXT NOT NULL DEFAULT 'strength'"],
        ["cardio_modality", "cardio_modality TEXT"],
        ["distance_m", "distance_m INTEGER"],
        ["duration_sec", "duration_sec INTEGER"],
        ["intervals", "intervals INTEGER"],
        ["work_sec", "work_sec INTEGER"],
        ["target_pace", "target_pace TEXT"],
        ["target_rpe", "target_rpe REAL"],
        ["circuit_mode", "circuit_mode TEXT"],
        ["circuit_id", "circuit_id INTEGER"],
      ],
    ],
    [
      "workout_sessions",
      [
        ["session_rpe", "session_rpe REAL"],
        ["soreness", "soreness INTEGER"],
      ],
    ],
    [
      "workout_session_exercises",
      [
        ["block_type", "block_type TEXT NOT NULL DEFAULT 'strength'"],
        ["cardio_meta_json", "cardio_meta_json TEXT"],
      ],
    ],
    [
      "workflows",
      [
        ["folder_id", "folder_id INTEGER REFERENCES workflow_folders(id) ON DELETE SET NULL"],
        ["last_webhook_payload_json", "last_webhook_payload_json TEXT"],
        ["last_webhook_at", "last_webhook_at INTEGER"],
      ],
    ],
    [
      "workflow_runs",
      [
        ["retry_count", "retry_count INTEGER NOT NULL DEFAULT 0"],
        ["entity_key", "entity_key TEXT"],
        ["claimed_at", "claimed_at INTEGER"],
      ],
    ],
    [
      "workout_set_logs",
      [
        ["distance_m", "distance_m INTEGER"],
        ["duration_sec", "duration_sec INTEGER"],
        ["rounds_completed", "rounds_completed REAL"],
        ["pace_text", "pace_text TEXT"],
      ],
    ],
    [
      "class_schedules",
      [["staff_id", "staff_id INTEGER REFERENCES staff(id) ON DELETE SET NULL"]],
    ],
    [
      "class_sessions",
      [["staff_id", "staff_id INTEGER REFERENCES staff(id) ON DELETE SET NULL"]],
    ],
    [
      "client_memberships",
      [
        ["gocardless_customer_id", "gocardless_customer_id TEXT"],
        ["gocardless_mandate_id", "gocardless_mandate_id TEXT"],
        ["gocardless_subscription_id", "gocardless_subscription_id TEXT"],
        ["gocardless_status", "gocardless_status TEXT"],
        ["gocardless_billing_request_id", "gocardless_billing_request_id TEXT"],
      ],
    ],
    [
      "automation_log",
      [
        ["message_position", "message_position INTEGER"],
        ["body", "body TEXT"],
        ["client_id", "client_id INTEGER"],
        ["lead_id", "lead_id INTEGER"],
        ["error", "error TEXT"],
      ],
    ],
    [
      "automation_queue",
      [["message_position", "message_position INTEGER"]],
    ],
    [
      "email_messages",
      [["has_unsubscribe", "has_unsubscribe INTEGER"]],
    ],
  ] as Array<[string, Array<[string, string]>]>) {
    const cols = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.length) continue;
    const have = new Set(cols.map((c) => c.name));
    for (const [col, ddl] of defs) {
      if (!have.has(col)) {
        sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
      }
    }
  }

  // Hot-path performance indexes across core tenant tables (idempotent).
  sqlite.exec(`
    CREATE INDEX IF NOT EXISTS idx_clients_email_lower ON clients(lower(trim(email)));
    CREATE INDEX IF NOT EXISTS idx_clients_phone ON clients(phone);
    CREATE INDEX IF NOT EXISTS idx_clients_created_at ON clients(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_leads_board ON leads(inbox_only, pipeline_id, stage_id);
    CREATE INDEX IF NOT EXISTS idx_leads_client ON leads(client_id);
    CREATE INDEX IF NOT EXISTS idx_leads_stage ON leads(stage_id);
    CREATE INDEX IF NOT EXISTS idx_leads_inbox_created ON leads(inbox_only, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_leads_email_lower ON leads(lower(trim(email)));
    CREATE INDEX IF NOT EXISTS idx_email_messages_dir_read ON email_messages(direction, is_read, internal_date DESC);
    CREATE INDEX IF NOT EXISTS idx_email_messages_dir_date ON email_messages(direction, internal_date DESC);
    CREATE INDEX IF NOT EXISTS idx_lead_messages_provider ON lead_messages(provider_message_id);
    CREATE INDEX IF NOT EXISTS idx_client_messages_provider ON client_messages(provider_message_id);
    CREATE INDEX IF NOT EXISTS idx_lead_messages_dir_created ON lead_messages(direction, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_client_messages_dir_created ON client_messages(direction, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_payments_created_at ON payments(created_at);
    CREATE INDEX IF NOT EXISTS idx_payments_package ON payments(package_id);
    CREATE INDEX IF NOT EXISTS idx_payments_appointment ON payments(appointment_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_appointment ON sessions(appointment_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_date ON sessions(date);
    CREATE INDEX IF NOT EXISTS idx_appointments_status_date ON appointments(status, date);
    CREATE INDEX IF NOT EXISTS idx_appointments_client_status_date ON appointments(client_id, status, date);
    CREATE INDEX IF NOT EXISTS idx_client_memberships_status_client ON client_memberships(status, client_id);
    CREATE INDEX IF NOT EXISTS idx_packages_active_expiry ON packages(is_active, expiry_date);
    CREATE INDEX IF NOT EXISTS idx_client_packages_status_client ON client_packages(status, client_id);
    CREATE INDEX IF NOT EXISTS idx_session_bookings_status_client ON session_bookings(status, client_id);
    CREATE INDEX IF NOT EXISTS idx_lead_stage_events_to_stage_at ON lead_stage_events(to_stage_id, at);
    CREATE INDEX IF NOT EXISTS idx_adonis_actions_created_at ON adonis_actions(created_at);
    CREATE INDEX IF NOT EXISTS idx_adonis_actions_executed_at ON adonis_actions(executed_at);
    CREATE INDEX IF NOT EXISTS idx_automation_queue_run_status ON automation_queue(run_id, status);
    CREATE INDEX IF NOT EXISTS idx_workflows_folder ON workflows(folder_id);
    CREATE INDEX IF NOT EXISTS idx_workflow_runs_entity ON workflow_runs(entity_key, status);
    CREATE INDEX IF NOT EXISTS idx_automation_queue_kind_status_sent ON automation_queue(kind, status, sent_at);
    CREATE INDEX IF NOT EXISTS idx_offer_orders_payment ON offer_orders(payment_id);
    CREATE INDEX IF NOT EXISTS idx_offer_orders_status_paid ON offer_orders(status, paid_at);
    CREATE INDEX IF NOT EXISTS idx_offer_orders_client ON offer_orders(client_id);
    CREATE INDEX IF NOT EXISTS idx_gift_vouchers_source_created ON gift_vouchers(source, cancelled_at, created_at);
    CREATE INDEX IF NOT EXISTS idx_gift_vouchers_purchaser ON gift_vouchers(purchaser_client_id);
    CREATE INDEX IF NOT EXISTS idx_voucher_orders_status_paid ON voucher_orders(status, paid_at);
    CREATE INDEX IF NOT EXISTS idx_activity_log_created_at ON activity_log(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_activity_log_type_created ON activity_log(type, created_at);
    CREATE INDEX IF NOT EXISTS idx_site_requests_status ON site_requests(status);
  `);

  // One-time backfill of email_messages.has_unsubscribe for existing rows so
  // inbox badge queries never scan body_html/body_text overflow pages.
  const needBackfill = sqlite
    .prepare("SELECT 1 FROM email_messages WHERE has_unsubscribe IS NULL LIMIT 1")
    .get();
  if (needBackfill) {
    sqlite.exec(`
      UPDATE email_messages
      SET has_unsubscribe = CASE
        WHEN instr(lower(coalesce(body_html, '')), 'unsubscribe') > 0
          OR instr(lower(coalesce(body_text, '')), 'unsubscribe') > 0
        THEN 1 ELSE 0
      END
      WHERE has_unsubscribe IS NULL
    `);
  }
}
