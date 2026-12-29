import "server-only";
import { eq } from "drizzle-orm";

import { controlDb } from "@/lib/db/control";
import { gocardlessConnections } from "@/lib/db/schema";
import { decryptToken, encryptToken } from "@/lib/google/tokenCrypto";
import { readTokenPayload, signTokenPayload } from "@/lib/signedToken";
import { gocardlessMode, type GoCardlessCreditor } from "./api";
import type { GoCardlessEnv } from "./model";

/**
 * One connected GoCardless Partner account per business (control table
 * `gocardless_connections`). Access tokens are AES-256-GCM encrypted at rest
 * using `@/lib/google/tokenCrypto`.
 */

export interface GoCardlessConnection {
  tenantId: number;
  organisationId: string;
  creditorId: string | null;
  creditorName: string | null;
  email: string | null;
  environment: GoCardlessEnv;
  schemes: string[];
  verificationStatus: "successful" | "in_review" | "action_required";
  connectedAt: number;
}

function parseSchemes(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string" && x.trim().length > 0) : [];
  } catch {
    return [];
  }
}

function toView(r: typeof gocardlessConnections.$inferSelect): GoCardlessConnection {
  const status =
    r.verificationStatus === "successful" || r.verificationStatus === "action_required"
      ? r.verificationStatus
      : "in_review";
  return {
    tenantId: r.tenantId,
    organisationId: r.organisationId,
    creditorId: r.creditorId,
    creditorName: r.creditorName,
    email: r.email,
    environment: r.environment === "live" ? "live" : "sandbox",
    schemes: parseSchemes(r.schemes),
    verificationStatus: status,
    connectedAt: r.connectedAt,
  };
}

/**
 * The business's connected GoCardless account matching the active platform mode
 * (`sandbox` vs `live`), or null.
 */
export function getGoCardlessConnection(tenantId: number): GoCardlessConnection | null {
  const r = controlDb
    .select()
    .from(gocardlessConnections)
    .where(eq(gocardlessConnections.tenantId, tenantId))
    .get();
  if (!r) return null;
  const activeMode = gocardlessMode();
  if (activeMode !== null && r.environment !== activeMode) return null;
  return toView(r);
}

/** Return the decrypted GoCardless OAuth access token for this tenant, or null. */
export function getGoCardlessAccessToken(
  tenantId: number,
): { token: string; environment: GoCardlessEnv; organisationId: string } | null {
  const r = controlDb
    .select()
    .from(gocardlessConnections)
    .where(eq(gocardlessConnections.tenantId, tenantId))
    .get();
  if (!r) return null;
  const activeMode = gocardlessMode();
  if (activeMode !== null && r.environment !== activeMode) return null;
  try {
    const token = decryptToken(r.accessToken);
    if (!token) return null;
    return {
      token,
      environment: r.environment === "live" ? "live" : "sandbox",
      organisationId: r.organisationId,
    };
  } catch {
    return null;
  }
}

/** Whether Direct Debit links & mandates can be created for this tenant right now. */
export function canCollectDirectDebit(
  conn: Pick<GoCardlessConnection, "environment" | "verificationStatus"> | null,
): boolean {
  if (!conn) return false;
  if (conn.environment === "sandbox") return true;
  return conn.verificationStatus !== "action_required";
}

/** Map an incoming GoCardless webhook `organisation` ID back to the owning tenant. */
export function tenantForGoCardlessOrg(organisationId: string): number | null {
  const r = controlDb
    .select({ t: gocardlessConnections.tenantId })
    .from(gocardlessConnections)
    .where(eq(gocardlessConnections.organisationId, organisationId))
    .get();
  return r?.t ?? null;
}

function creditorMeta(creditor: GoCardlessCreditor | null) {
  const schemes = Array.from(
    new Set(
      (creditor?.scheme_identifiers ?? [])
        .filter((s) => !s.status || s.status === "active" || s.status === "pending")
        .map((s) => s.scheme)
        .filter(Boolean),
    ),
  );
  return {
    creditorId: creditor?.id ?? null,
    creditorName: creditor?.name ?? null,
    schemes: JSON.stringify(schemes),
    verificationStatus: creditor?.verification_status ?? "in_review",
  };
}

export function saveGoCardlessConnection(opts: {
  tenantId: number;
  organisationId: string;
  accessToken: string;
  environment: GoCardlessEnv;
  email?: string | null;
  creditor: GoCardlessCreditor | null;
}): void {
  const now = Date.now();
  const meta = creditorMeta(opts.creditor);
  const encrypted = encryptToken(opts.accessToken);
  controlDb
    .delete(gocardlessConnections)
    .where(eq(gocardlessConnections.organisationId, opts.organisationId))
    .run();
  controlDb
    .delete(gocardlessConnections)
    .where(eq(gocardlessConnections.tenantId, opts.tenantId))
    .run();
  controlDb
    .insert(gocardlessConnections)
    .values({
      tenantId: opts.tenantId,
      organisationId: opts.organisationId,
      creditorId: meta.creditorId,
      creditorName: meta.creditorName,
      email: opts.email ?? null,
      accessToken: encrypted,
      environment: opts.environment,
      schemes: meta.schemes,
      verificationStatus: meta.verificationStatus,
      connectedAt: now,
      updatedAt: now,
    })
    .run();
}

export function updateGoCardlessCreditor(
  tenantId: number,
  creditor: GoCardlessCreditor,
): void {
  const meta = creditorMeta(creditor);
  controlDb
    .update(gocardlessConnections)
    .set({ ...meta, updatedAt: Date.now() })
    .where(eq(gocardlessConnections.tenantId, tenantId))
    .run();
}

export function removeGoCardlessConnection(tenantId: number): void {
  controlDb
    .delete(gocardlessConnections)
    .where(eq(gocardlessConnections.tenantId, tenantId))
    .run();
}

// ── Signed OAuth state (prevents CSRF / cross-tenant connect) ─────────────────

const STATE_TTL_MS = 30 * 60 * 1000;

export function signGoCardlessConnectState(tenantId: number, userId: number): string | null {
  return signTokenPayload({
    k: "gocardless-connect",
    t: tenantId,
    u: userId,
    e: Date.now() + STATE_TTL_MS,
  });
}

export function readGoCardlessConnectState(
  state: string,
): { tenantId: number; userId: number } | null {
  const p = readTokenPayload(state);
  if (!p || p.k !== "gocardless-connect") return null;
  const t = Number(p.t);
  const u = Number(p.u);
  const e = Number(p.e);
  if (!Number.isInteger(t) || !Number.isInteger(u) || !Number.isFinite(e) || e < Date.now()) {
    return null;
  }
  return { tenantId: t, userId: u };
}
