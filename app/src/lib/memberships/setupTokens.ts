import "server-only";

import { readTokenPayload, signTokenPayload } from "@/lib/signedToken";
import type { RecurringBillingRail } from "./billingModel";

export const BILLING_SETUP_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Preserve exact token kinds so links already emailed to members keep working.
 */
function tokenKindForRail(rail: RecurringBillingRail): "membership-switch" | "gc-dd-setup" {
  return rail === "gocardless" ? "gc-dd-setup" : "membership-switch";
}

function routePrefixForRail(rail: RecurringBillingRail): "m" | "dd" {
  return rail === "gocardless" ? "dd" : "m";
}

export function signBillingSetupToken(
  rail: RecurringBillingRail,
  tenantId: number,
  clientMembershipId: number,
  nowMs = Date.now(),
): string | null {
  return signTokenPayload({
    k: tokenKindForRail(rail),
    t: tenantId,
    m: clientMembershipId,
    e: nowMs + BILLING_SETUP_TOKEN_TTL_MS,
  });
}

export function readBillingSetupToken(
  rail: RecurringBillingRail,
  token: string,
  nowMs = Date.now(),
): { tenantId: number; clientMembershipId: number } | null {
  const p = readTokenPayload(token);
  if (!p || p.k !== tokenKindForRail(rail)) return null;
  const t = Number(p.t);
  const m = Number(p.m);
  const e = Number(p.e);
  if (
    !Number.isInteger(t) ||
    t <= 0 ||
    !Number.isInteger(m) ||
    m <= 0 ||
    !Number.isFinite(e) ||
    e < nowMs
  ) {
    return null;
  }
  return { tenantId: t, clientMembershipId: m };
}

export function billingSetupUrl(
  rail: RecurringBillingRail,
  baseUrl: string,
  tenantId: number,
  clientMembershipId: number,
): string | null {
  const token = signBillingSetupToken(rail, tenantId, clientMembershipId);
  if (!token) return null;
  const prefix = routePrefixForRail(rail);
  return `${baseUrl.replace(/\/+$/, "")}/${prefix}/${encodeURIComponent(token)}`;
}
