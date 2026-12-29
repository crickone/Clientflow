"use server";

import { headers, type UnsafeUnwrappedHeaders } from "next/headers";

import {
  completeClientPasswordReset,
  requestClientPasswordReset,
} from "@/lib/clientapp/identity";
import { clientAppHost } from "@/lib/clientAppHost";
import { createClientSession } from "@/lib/clientAuth";
import { rateLimit } from "@/lib/rateLimit";

/** Best-effort client IP from the proxy header (see lib/rateLimit clientIp). */
function requestIp(): string {
  const xff = (/* @next-codemod-ignore sync request access still works in Next 15 (dev warning only); making this helper and its callers async is a separate migration */
  headers() as unknown as UnsafeUnwrappedHeaders).get("x-forwarded-for");
  if (xff) return xff.split(",")[0]!.trim();
  return (/* @next-codemod-ignore sync request access still works in Next 15 (dev warning only); making this helper and its callers async is a separate migration */
  headers() as unknown as UnsafeUnwrappedHeaders).get("x-real-ip")?.trim() || "unknown";
}

/**
 * Forgot-password request. ALWAYS resolves to { ok: true } so the UI can't be
 * used to probe which emails have an account (no enumeration). Rate-limited per
 * IP and per email; when throttled we still return success and simply do nothing.
 */
export async function requestClientResetAction(email: string): Promise<{ ok: true }> {
  const normEmail = String(email ?? "").trim().toLowerCase();

  const perIp = rateLimit(`client-reset-ip:${requestIp()}`, 5, 10 * 60 * 1000);
  const perEmail = rateLimit(`client-reset-email:${normEmail}`, 3, 60 * 60 * 1000);
  if (!perIp.ok || !perEmail.ok) return { ok: true };

  const hostTenantId = clientAppHost()?.tenantId ?? null;
  await requestClientPasswordReset(normEmail, undefined, hostTenantId);
  return { ok: true };
}

/**
 * Set a new password from a reset/invite token and immediately sign the member
 * into the client app so they land straight on /app without a redundant login.
 */
export async function completeClientResetAction(
  token: string,
  password: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const res = completeClientPasswordReset(String(token ?? ""), String(password ?? ""));
  if (!res.ok) return res;
  await createClientSession(res.session);
  return { ok: true };
}
