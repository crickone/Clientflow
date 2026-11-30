import "server-only";

import { readTokenPayload, signTokenPayload } from "@/lib/signedToken";

/**
 * The server copy of a campaign page's ViewContent, sent when the visitor
 * accepts the cookie banner (most visitors from an ad arrive without
 * consent, so the render cannot send it). The landing page signs this claim
 * at render: which business and site, the page view's event id (the same id
 * the browser Pixel uses, so Meta keeps one of the two) and the event's
 * fields. /api/site/view-content verifies it, so only a campaign page with
 * an offer on it can produce one, once per page view (the event id is the
 * queue key). Same signing as the checkout token (lib/signedToken.ts).
 */

export interface ViewContentClaim {
  tenantId: number;
  siteId: number;
  eventId: string;
  params: Record<string, unknown>;
  /** Expiry, ms. */
  exp: number;
}

/** A page left open this long before Accept is clicked no longer sends the server copy. */
export const VIEW_CONTENT_TOKEN_TTL_MS = 6 * 60 * 60 * 1000;

export function signViewContentToken(c: Omit<ViewContentClaim, "exp">, now = Date.now()): string | null {
  return signTokenPayload({ k: "view-content", t: c.tenantId, s: c.siteId, e: c.eventId, p: c.params, x: now + VIEW_CONTENT_TOKEN_TTL_MS });
}

export function verifyViewContentToken(token: string, now = Date.now()): ViewContentClaim | null {
  const p = readTokenPayload(token);
  if (!p || p.k !== "view-content") return null;
  const tenantId = Number(p.t);
  const siteId = Number(p.s);
  const exp = Number(p.x);
  const eventId = String(p.e ?? "");
  if (![tenantId, siteId].every((n) => Number.isInteger(n) && n > 0)) return null;
  if (!Number.isFinite(exp) || exp < now) return null;
  if (!/^vc-[\w-]{8,80}$/.test(eventId)) return null;
  const params = p.p && typeof p.p === "object" && !Array.isArray(p.p) ? (p.p as Record<string, unknown>) : null;
  if (!params) return null;
  return { tenantId, siteId, eventId, params, exp };
}
