import "server-only";

import { readTokenPayload, signTokenPayload } from "@/lib/signedToken";
import { normalizeEmail } from "./model";

export interface OutreachUnsubscribeClaim {
  tenantId: number;
  prospectId: number;
  email: string;
}

const TOKEN_KIND = "outreach_unsub";

/**
 * Mint a signed, non-expiring, non-single-use unsubscribe token for an
 * outreach recipient. Returns null if EMAIL_TOKEN_SECRET is unset or any
 * claim field is invalid.
 */
export function signOutreachUnsubscribeToken(
  claim: OutreachUnsubscribeClaim,
): string | null {
  if (
    !Number.isSafeInteger(claim.tenantId) ||
    claim.tenantId <= 0 ||
    !Number.isSafeInteger(claim.prospectId) ||
    claim.prospectId <= 0
  ) {
    return null;
  }

  const email = normalizeEmail(claim.email);
  if (!email) return null;

  return signTokenPayload({
    k: TOKEN_KIND,
    t: claim.tenantId,
    p: claim.prospectId,
    e: email,
  });
}

/**
 * Verify and decode a signed outreach unsubscribe token. Fails closed and
 * returns null (never throws) on unset secret, bad signature, wrong kind,
 * or invalid claim fields.
 */
export function readOutreachUnsubscribeToken(
  token: string,
): OutreachUnsubscribeClaim | null {
  try {
    if (typeof token !== "string" || !token) return null;
    const payload = readTokenPayload(token);
    if (!payload) return null;

    if (payload.k !== TOKEN_KIND) return null;

    const tenantId = payload.t;
    const prospectId = payload.p;
    const rawEmail = payload.e;

    if (
      typeof tenantId !== "number" ||
      !Number.isSafeInteger(tenantId) ||
      tenantId <= 0
    ) {
      return null;
    }
    if (
      typeof prospectId !== "number" ||
      !Number.isSafeInteger(prospectId) ||
      prospectId <= 0
    ) {
      return null;
    }
    if (typeof rawEmail !== "string") return null;

    const email = normalizeEmail(rawEmail);
    if (!email) return null;

    return { tenantId, prospectId, email };
  } catch {
    return null;
  }
}
