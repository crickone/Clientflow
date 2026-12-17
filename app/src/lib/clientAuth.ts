import "server-only";

import crypto from "node:crypto";
import { cache } from "react";
import { cookies, type UnsafeUnwrappedCookies } from "next/headers";
import { redirect } from "next/navigation";
import { eq, lt } from "drizzle-orm";

import { authDb, CLIENT_SESSION_COOKIE } from "@/lib/db/control";
import { getTenantDbById } from "@/lib/db/tenant";
import { clientAppBaseUrl, clientAppHost } from "@/lib/clientAppHost";
import { clientCredentials, clientSessions, clients, type Client } from "@/lib/db/schema";
import { hashPassword } from "@/lib/auth";
import {
  authenticateClient,
  consumeClientSwitchHandoff,
  createClientSwitchHandoff,
  listLinkedClientAccounts,
  type ClientSessionInfo,
  type LinkedClientAccount,
} from "@/lib/clientapp/identity";
import { onboardingFor } from "@/lib/agreements";
import { tokenKey } from "@/lib/security/tokenKey";

export { CLIENT_SESSION_COOKIE, consumeClientSwitchHandoff, hashPassword, listLinkedClientAccounts };
export type { ClientSessionInfo, LinkedClientAccount };

const TTL_MS = 60 * 24 * 60 * 60 * 1000; // 60 days

/** Validate email + password (and optional custom-domain tenant) against the control-plane client credentials. */
export function loginClient(email: string, password: string, hostTenantId?: number | null): ClientSessionInfo | null {
  const res = authenticateClient({ email, password, hostTenantId });
  return res.ok ? res.session : null;
}

export async function createClientSession(info: ClientSessionInfo): Promise<void> {
  const id = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + TTL_MS);
  authDb.insert(clientSessions).values({
    id: tokenKey(id),
    credentialId: info.credentialId,
    tenantId: info.tenantId,
    clientId: info.clientId,
    expiresAt,
  }).run();
  (await cookies()).set(CLIENT_SESSION_COOKIE, id, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
}

export async function destroyClientSession(): Promise<void> {
  const token = (await cookies()).get(CLIENT_SESSION_COOKIE)?.value;
  if (token) authDb.delete(clientSessions).where(eq(clientSessions.id, tokenKey(token))).run();
  (await cookies()).delete(CLIENT_SESSION_COOKIE);
}

/** The current client-app session (memoised), or null. */
export const getClientSession = cache((): ClientSessionInfo | null => {
  let token: string | undefined;
  try {
    token = (/* @next-codemod-ignore sync request access still works in Next 15 (dev warning only); making this helper and its callers async is a separate migration */
    cookies() as unknown as UnsafeUnwrappedCookies).get(CLIENT_SESSION_COOKIE)?.value;
  } catch {
    return null;
  }
  if (!token) return null;
  const row = authDb.select().from(clientSessions).where(eq(clientSessions.id, tokenKey(token))).get();
  if (!row) return null;
  if (row.expiresAt.getTime() < Date.now()) return null;
  return { credentialId: row.credentialId, tenantId: row.tenantId, clientId: row.clientId };
});

export interface CurrentClient {
  clientId: number;
  tenantId: number;
  client: Client;
}

/** Resolve the signed-in client's row directly from their own session's tenant DB. */
export function getCurrentClient(): CurrentClient | null {
  const s = getClientSession();
  if (!s) return null;
  // On a business's own domain only that business's members are signed in.
  const onHost = clientAppHost();
  if (onHost && onHost.tenantId !== s.tenantId) return null;
  const tenantDb = getTenantDbById(s.tenantId);
  const client = tenantDb.select().from(clients).where(eq(clients.id, s.clientId)).get();
  if (!client) return null;
  return { clientId: s.clientId, tenantId: s.tenantId, client };
}

export function requireClient(): CurrentClient {
  const c = getCurrentClient();
  if (!c) throw new Error("UNAUTHENTICATED_CLIENT");
  return c;
}

/**
 * Page guard: redirect to the client login when not signed in, and to the
 * welcome steps while the member still has documents to agree to or the
 * Welcome Q&A to answer (lib/agreements.ts; only when the business has it on).
 */
export function requireClientPage(): CurrentClient {
  const c = getCurrentClient();
  if (!c) redirect("/app/login");
  if (onboardingFor(c.clientId)) redirect("/app/welcome");
  return c;
}

export function purgeExpiredClientSessions() {
  authDb.delete(clientSessions).where(lt(clientSessions.expiresAt, new Date())).run();
}

/**
 * Switch the active client-app session to another linked business the signed-in
 * member belongs to (e.g. from Inspire Health & Fitness on its custom domain to
 * Clonmel Commercials on app.adonisagent.ie, or vice versa).
 * - On the shared app domain: swaps the `client_sessions` row in-place (`/app`).
 * - On a business's custom domain: mints a 60s single-use handoff token and
 *   redirects straight to the target business's `/api/client-auth/handoff` URL
 *   so the user never has to re-enter their password.
 */
export async function switchClientSessionAccount(
  targetTenantId: number,
): Promise<{ ok: true; businessName: string; redirectUrl: string } | { ok: false; error: string }> {
  const token = (await cookies()).get(CLIENT_SESSION_COOKIE)?.value;
  if (!token) return { ok: false, error: "Not signed in." };
  const current = getClientSession();
  if (!current) return { ok: false, error: "Not signed in." };

  const linked = listLinkedClientAccounts(current);
  const target = linked.find((a) => a.tenantId === targetTenantId);
  if (!target) {
    return { ok: false, error: "That business isn't linked to your current login." };
  }

  const onHost = clientAppHost();
  if (onHost && onHost.tenantId !== target.tenantId) {
    const handoffToken = createClientSwitchHandoff({
      credentialId: target.credentialId,
      tenantId: target.tenantId,
      clientId: target.clientId,
    });
    const targetBase = clientAppBaseUrl(target.tenantId);
    return {
      ok: true,
      businessName: target.businessName,
      redirectUrl: `${targetBase}/api/client-auth/handoff?token=${encodeURIComponent(handoffToken)}`,
    };
  }

  authDb.transaction((tx) => {
    tx.update(clientSessions)
      .set({
        credentialId: target.credentialId,
        tenantId: target.tenantId,
        clientId: target.clientId,
      })
      .where(eq(clientSessions.id, tokenKey(token)))
      .run();
    tx.update(clientCredentials)
      .set({ lastLoginAt: new Date() })
      .where(eq(clientCredentials.id, target.credentialId))
      .run();
  });

  return { ok: true, businessName: target.businessName, redirectUrl: "/app" };
}
